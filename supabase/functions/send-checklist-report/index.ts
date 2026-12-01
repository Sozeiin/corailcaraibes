import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.7";
import { Resend } from "npm:resend@2.0.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

interface ChecklistReportRequest {
  checklistId: string;
  recipientEmail: string;
  customerName: string;
  boatName: string;
  type: 'checkin' | 'checkout';
}

const handler = async (req: Request): Promise<Response> => {
  // Handle CORS preflight requests
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const requestBody = await req.json();
    console.log('=== DEBUT EDGE FUNCTION ===');
    console.log('Request body:', requestBody);
    
    const { checklistId, recipientEmail, customerName, boatName, type }: ChecklistReportRequest = requestBody;

    if (!checklistId || !recipientEmail) {
      console.error('Missing required fields:', { checklistId, recipientEmail });
      return new Response(JSON.stringify({ error: 'Missing required fields' }), {
        status: 400,
        headers: { "Content-Type": "application/json", ...corsHeaders },
      });
    }

    console.log('Processing email request for:', { checklistId, recipientEmail, customerName, boatName, type });

    // Initialize Supabase client
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const supabaseKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    
    console.log('Supabase config check:', { 
      hasUrl: !!supabaseUrl, 
      hasKey: !!supabaseKey,
      url: supabaseUrl?.substring(0, 20) + '...'
    });
    
    const supabase = createClient(supabaseUrl ?? '', supabaseKey ?? '');

    // Get checklist data
    console.log('=== FETCHING CHECKLIST DATA ===');
    const { data: checklist, error: checklistError } = await supabase
      .from('boat_checklists')
      .select(`
        *,
        boats(name, model, serial_number, year, base_id),
        profiles(name, email),
        boat_checklist_items(
          *,
          checklist_items(name, category, is_required)
        )
      `)
      .eq('id', checklistId)
      .single();

    if (checklistError) {
      console.error('Checklist fetch error:', checklistError);
      return new Response(JSON.stringify({ error: `Failed to fetch checklist: ${checklistError.message}` }), {
        status: 500,
        headers: { "Content-Type": "application/json", ...corsHeaders },
      });
    }

    // Resolve base timezone
    let baseTimezone = 'America/Martinique';
    if ((checklist as any)?.boats?.base_id) {
      const { data: baseRow } = await supabase
        .from('bases')
        .select('timezone')
        .eq('id', (checklist as any).boats.base_id)
        .maybeSingle();
      if (baseRow?.timezone) baseTimezone = baseRow.timezone;
    }
    console.log('🌍 Using base timezone:', baseTimezone);

    console.log('Checklist data fetched successfully:', checklist?.id);

    // Initialize Resend
    const resendApiKey = Deno.env.get("RESEND_API_KEY");
    console.log('=== CHECKING RESEND ===');
    console.log('Has Resend key:', !!resendApiKey);
    
    if (!resendApiKey) {
      console.error('RESEND_API_KEY not found');
      return new Response(JSON.stringify({ error: 'RESEND_API_KEY not configured' }), {
        status: 500,
        headers: { "Content-Type": "application/json", ...corsHeaders },
      });
    }

    console.log('Resend initialized successfully');
    const resend = new Resend(resendApiKey);

    // Generate complete HTML report
    console.log('=== GENERATING COMPLETE REPORT ===');
    const htmlReport = generateHTMLReport(checklist, boatName, customerName, type, baseTimezone);

    // Dossier complet (état des lieux + certificat de signature électronique) en pièce jointe
    let dossierAttachment: { filename: string; content: string } | null = null;
    try {
      const r = await fetch(`${supabaseUrl}/functions/v1/generate-checklist-pdf`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${supabaseKey}`, apikey: supabaseKey ?? '' },
        body: JSON.stringify({ checklistId, customerName, type }),
      });
      const j = await r.json();
      if (j?.html) {
        const bytes = new TextEncoder().encode(j.html);
        let bin = '';
        for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        dossierAttachment = { filename: `dossier-${type}-${(boatName || 'bateau').replace(/[^a-z0-9]+/gi, '-')}.html`, content: btoa(bin) };
      }
    } catch (e) {
      console.error('Dossier attachment failed:', e);
    }

    console.log('About to send email...');
    console.log('From: Marina Reports <service.technique@corail.corailapp.fr>');
    console.log('To:', recipientEmail);
    console.log('Subject: Rapport', type);

    const emailResponse = await resend.emails.send({
      from: "Corail caraibes <service.technique@corail.corailapp.fr>",
      to: [recipientEmail],
      subject: `Rapport ${type === 'checkin' ? 'Check-in' : 'Check-out'} - ${boatName}`,
      html: htmlReport,
      attachments: dossierAttachment ? [dossierAttachment] : undefined,
    });

    console.log('=== RESEND RESPONSE ===');
    console.log('Full response:', JSON.stringify(emailResponse, null, 2));

    if (emailResponse.error) {
      console.error('Resend returned error:', emailResponse.error);
      return new Response(JSON.stringify({ 
        error: 'Resend error', 
        details: emailResponse.error 
      }), {
        status: 500,
        headers: { "Content-Type": "application/json", ...corsHeaders },
      });
    }

    console.log('=== EMAIL ENVOYÉ AVEC SUCCÈS ===');
    console.log('Email ID:', emailResponse.data?.id);

    return new Response(JSON.stringify({ 
      success: true, 
      emailId: emailResponse.data?.id
    }), {
      status: 200,
      headers: { "Content-Type": "application/json", ...corsHeaders },
    });

  } catch (error: any) {
    console.error("=== ERREUR DANS EDGE FUNCTION ===");
    console.error("Error message:", error.message);
    console.error("Error stack:", error.stack);
    
    return new Response(JSON.stringify({ 
      error: error.message,
      stack: error.stack
    }), {
      status: 500,
      headers: { "Content-Type": "application/json", ...corsHeaders },
    });
  }
};

function timezoneLabel(tz: string): string {
  switch (tz) {
    case 'America/Martinique': return 'Martinique';
    case 'America/Guadeloupe': return 'Guadeloupe';
    case 'Europe/Paris': return 'Paris';
    default: return tz.split('/').pop() || tz;
  }
}

function fmtDateInTz(date: Date | string | null | undefined, tz: string): string {
  if (!date) return '';
  const d = typeof date === 'string' ? new Date(date) : date;
  if (isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('fr-FR', { timeZone: tz, day: '2-digit', month: '2-digit', year: 'numeric' }).format(d);
}

function fmtDateTimeInTz(date: Date | string | null | undefined, tz: string): string {
  if (!date) return '';
  const d = typeof date === 'string' ? new Date(date) : date;
  if (isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('fr-FR', {
    timeZone: tz,
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit'
  }).format(d);
}

function generateHTMLReport(checklist: any, boatName: string, customerName: string, type: string, baseTimezone: string = 'America/Martinique'): string {
  const tzLabel = timezoneLabel(baseTimezone);
  const statusLabels = {
    'ok': 'OK ✅',
    'needs_repair': 'Réparation nécessaire ❌',
    'not_checked': 'Non vérifié ⚠️'
  };

  const overallStatusLabels = {
    'ok': 'Excellent ✅',
    'needs_attention': 'Attention requise ⚠️',
    'major_issues': 'Problèmes majeurs ❌'
  };

  const groupedItems = checklist.boat_checklist_items.reduce((acc: any, item: any) => {
    const category = item.checklist_items.category || 'Autre';
    if (!acc[category]) {
      acc[category] = [];
    }
    acc[category].push(item);
    return acc;
  }, {});

  const categoriesHTML = Object.entries(groupedItems).map(([category, items]: [string, any]) => `
    <div style="margin-bottom: 20px;">
      <h3 style="color: #2563eb; border-bottom: 2px solid #e5e7eb; padding-bottom: 8px; margin-bottom: 12px;">
        ${category}
      </h3>
      <table style="width: 100%; border-collapse: collapse;">
        <thead>
          <tr style="background-color: #f9fafb;">
            <th style="text-align: left; padding: 8px; border: 1px solid #e5e7eb;">Élément</th>
            <th style="text-align: center; padding: 8px; border: 1px solid #e5e7eb;">Status</th>
            <th style="text-align: left; padding: 8px; border: 1px solid #e5e7eb;">Notes</th>
          </tr>
        </thead>
        <tbody>
          ${items.map((item: any) => `
            <tr>
              <td style="padding: 8px; border: 1px solid #e5e7eb;">
                ${item.checklist_items.name}
                ${item.checklist_items.is_required ? '<span style="color: #dc2626;">*</span>' : ''}
              </td>
              <td style="text-align: center; padding: 8px; border: 1px solid #e5e7eb;">
                ${statusLabels[item.status] || item.status}
              </td>
              <td style="padding: 8px; border: 1px solid #e5e7eb;">
                ${item.notes || '-'}
              </td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  `).join('');

  return `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <title>Rapport ${type === 'checkin' ? 'Check-in' : 'Check-out'}</title>
      <style>
        body { font-family: Arial, sans-serif; line-height: 1.6; color: #333; max-width: 800px; margin: 0 auto; padding: 20px; }
        .header { text-align: center; margin-bottom: 30px; padding: 20px; background-color: #f8fafc; border-radius: 8px; }
        .info-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; margin-bottom: 30px; }
        .info-card { padding: 15px; background-color: #f9fafb; border-radius: 8px; border-left: 4px solid #2563eb; }
        .overall-status { text-align: center; padding: 15px; margin: 20px 0; border-radius: 8px; font-weight: bold; }
        .status-ok { background-color: #dcfce7; color: #166534; }
        .status-attention { background-color: #fef3c7; color: #92400e; }
        .status-issues { background-color: #fee2e2; color: #991b1b; }
        .signature-section { margin-top: 30px; padding: 20px; background-color: #f8fafc; border-radius: 8px; }
        .footer { margin-top: 40px; text-align: center; font-size: 12px; color: #6b7280; }
      </style>
    </head>
    <body>
      <div class="header">
        <h1>Rapport ${type === 'checkin' ? 'Check-in' : 'Check-out'}</h1>
        <p>Bateau: <strong>${boatName}</strong></p>
        <p>Date: ${fmtDateInTz(checklist.checklist_date, baseTimezone)} <span style="color:#6b7280;">(heure ${tzLabel})</span></p>
      </div>

      <div class="info-grid">
        <div class="info-card">
          <h3>Client</h3>
          <p><strong>Nom:</strong> ${customerName}</p>
        </div>
        <div class="info-card">
          <h3>Technicien</h3>
          <p><strong>Nom:</strong> ${checklist.profiles?.name || 'N/A'}</p>
          <p><strong>Email:</strong> ${checklist.profiles?.email || 'N/A'}</p>
        </div>
      </div>

      <div class="overall-status status-${checklist.overall_status === 'ok' ? 'ok' : checklist.overall_status === 'needs_attention' ? 'attention' : 'issues'}">
        <h2>État Général: ${overallStatusLabels[checklist.overall_status] || checklist.overall_status}</h2>
      </div>

      <h2>Détail de l'inspection</h2>
      ${categoriesHTML}

      ${checklist.general_notes ? `
        <div style="margin-top: 30px; padding: 20px; background-color: #f8fafc; border-radius: 8px;">
          <h3>Notes générales</h3>
          <p>${checklist.general_notes}</p>
        </div>
      ` : ''}

      <div class="signature-section">
        <h3>Signatures</h3>
        <p>Ce rapport a été généré automatiquement et signé électroniquement.</p>
        ${checklist.signature_date ? `<p><strong>Signature technicien:</strong> ${fmtDateTimeInTz(checklist.signature_date, baseTimezone)} (heure ${tzLabel})</p>` : ''}
        ${checklist.customer_signature_date ? `<p><strong>Signature client:</strong> ${fmtDateTimeInTz(checklist.customer_signature_date, baseTimezone)} (heure ${tzLabel})</p>` : ''}
      </div>

      <div class="footer">
        <p>Rapport généré automatiquement le ${fmtDateTimeInTz(new Date(), baseTimezone)} (heure ${tzLabel})</p>
        <p>Corail Caraibes</p>
      </div>
    </body>
    </html>
  `;
}

serve(handler);