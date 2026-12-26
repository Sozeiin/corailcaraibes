import { useWorkingBase, WorkingBaseSelect } from '@/hooks/useWorkingBase';
import { isAllBasesRole } from '@/lib/baseScope';
import React, { useState, useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { useFormState } from '@/contexts/FormStateContext';
import { useFormPersistence } from '@/hooks/useFormPersistence';
import { useToast } from '@/hooks/use-toast';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import { Separator } from '@/components/ui/separator';
import { Intervention, Boat, Base } from '@/types';
import { InterventionPartsManager, InterventionPart } from './InterventionPartsManager';
import { useNotifications } from '@/hooks/useNotifications';
import { Gauge, Wrench } from 'lucide-react';
import { getLocalDateString, formatDateSafe } from '@/lib/dateUtils';

interface InterventionDialogProps {
  isOpen: boolean;
  onClose: () => void;
  intervention?: Intervention | null;
  defaultBoatId?: string;
}

interface InterventionFormData {
  title: string;
  description: string;
  boatId: string;
  technicianId: string;
  status: string;
  scheduledDate: string;
  baseId: string;
  interventionType: string;
}

export function InterventionDialog({ isOpen, onClose, intervention, defaultBoatId }: InterventionDialogProps) {
  const { user } = useAuth();
  const { toast } = useToast();
  const { createNotification } = useNotifications();
  const { registerForm, unregisterForm } = useFormState();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [interventionParts, setInterventionParts] = useState<InterventionPart[]>([]);
  const isEditMode = Boolean(intervention?.id && intervention.id.trim() !== '');

  const form = useForm<InterventionFormData>({
    defaultValues: {
      title: '',
      description: '',
      boatId: '',
      technicianId: '',
      status: 'scheduled',
      scheduledDate: '',
      baseId: '',
      interventionType: 'maintenance',
    },
  });

  const { data: boats = [], isLoading: boatsLoading } = useQuery({
    queryKey: ['boats', 'intervention-dialog'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('boats')
        .select('*')
        .order('name');

      if (error) throw error;
      return data;
    }
  });

  // Direction (sans base de rattachement) : l'intervention suit la base du bateau choisi
  const watchedBoatId = form.watch('boatId');
  const boatBaseId: string = isAllBasesRole(user?.role)
    ? (boats as any[]).find((b) => b.id === watchedBoatId)?.base_id || ''
    : '';
  // Sans bateau, la Direction choisit la base de l'intervention (la base déjà enregistrée est conservée)
  const { baseId: workingBaseId, canChoose: canChooseBase } = useWorkingBase();
  const needsBaseChoice = canChooseBase && !boatBaseId && !form.watch('baseId');
  const selectedBaseId = boatBaseId || form.watch('baseId') || user?.baseId || (canChooseBase ? workingBaseId : '');
  const { data: requiresApproval = false } = useQuery({
    queryKey: ['intervention-parts-approval-required', user?.id, selectedBaseId],
    enabled: !!user?.id && !!selectedBaseId,
    queryFn: async () => {
      if (!selectedBaseId) return false;
      const { data, error } = await supabase.rpc('intervention_parts_require_approval', { p_base_id: selectedBaseId });
      if (error) throw error;
      return data;
    },
  });

  // Persistance des données du formulaire
  const { clearSavedData } = useFormPersistence(
    `intervention_${intervention?.id || 'new'}`,
    {
      ...form.getValues(),
      parts: interventionParts
    },
    (savedData) => {
      if (savedData) {
        Object.keys(savedData).forEach(key => {
          if (key !== 'parts') {
            form.setValue(key as any, savedData[key]);
          }
        });
        if (savedData.parts) {
          setInterventionParts(savedData.parts);
        }
        toast({
          title: "Brouillon restauré",
          description: "Vos données ont été restaurées.",
        });
      }
    },
    isOpen
  );

  // Enregistrer/désenregistrer le formulaire pour suspendre le refresh
  useEffect(() => {
    if (isOpen) {
      registerForm();
      console.log('📝 InterventionDialog enregistré');
    } else {
      unregisterForm();
      console.log('📝 InterventionDialog désenregistré');
    }
    
    return () => {
      unregisterForm();
    };
  }, [isOpen, registerForm, unregisterForm]);


  const { data: technicians = [], isLoading: techniciansLoading } = useQuery({
    queryKey: ['technicians', user?.role, user?.baseId],
    queryFn: async () => {
      if (!user) {
        return [];
      }

      let query = supabase
        .from('profiles')
        .select('*')
        .eq('role', 'technicien')
        .order('name');

      // Filtrage selon le rôle de l'utilisateur
      if (user.role === 'chef_base' || user.role === 'administratif') {
        // Chef de base et administratif : seulement les techniciens de leur base
        query = query.eq('base_id', user.baseId);
      }
      // Direction : tous les techniciens (pas de filtre)
      // Technicien : tous les techniciens pour information

      const { data, error } = await query;
      if (error) {
        console.error('Error fetching technicians:', error);
        throw error;
      }
      
      return data || [];
    },
    enabled: !!user
  });

  // Fetch existing intervention parts if editing
  const { data: existingParts = [], isLoading: partsLoading, isError: partsError } = useQuery({
    queryKey: ['intervention-parts', user?.id, intervention?.id],
    queryFn: async () => {
      if (!intervention?.id) return [];
      
      const { data, error } = await supabase
        .from('intervention_parts')
        .select(`
          *,
          stock_items(name, quantity, unit)
        `)
        .eq('intervention_id', intervention.id);

      if (error) throw error;

      return data.map(part => ({
        id: part.id,
        stockItemId: part.stock_item_id,
        partName: part.part_name,
        quantity: part.quantity,
        unitCost: part.unit_cost,
        totalCost: part.total_cost,
        notes: part.notes,
        approvalStatus: part.approval_status,
        approvalManaged: part.approval_managed,
        requestedBy: part.requested_by || undefined,
        componentId: part.component_id || undefined,
        availableQuantity: part.stock_items?.quantity
      }));
    },
    enabled: !!intervention?.id
  });

  useEffect(() => {
    if (isEditMode && intervention) {
      form.reset({
        title: intervention.title,
        description: intervention.description,
        boatId: intervention.boatId,
        technicianId: intervention.technicianId,
        status: intervention.status,
        scheduledDate: intervention.scheduledDate?.split('T')[0] || getLocalDateString(user?.timezone),
        baseId: intervention.baseId,
        interventionType: (intervention as any).intervention_type || 'maintenance',
      });
      setInterventionParts(existingParts);
    } else {
      form.reset({
        title: '',
        description: '',
        boatId: defaultBoatId || '',
        technicianId: user?.role === 'technicien' ? user.id : '',
        status: 'scheduled',
        scheduledDate: getLocalDateString(user?.timezone),
        baseId: user?.baseId || '',
        interventionType: 'maintenance'
      });
      setInterventionParts([]);
    }
  }, [intervention, form, user, isOpen, defaultBoatId, isEditMode]);

  // Separate effect for handling existing parts to avoid infinite loop
  useEffect(() => {
    if (isEditMode && intervention && existingParts.length > 0) {
      setInterventionParts(existingParts);
    }
  }, [intervention, existingParts, isEditMode]);

  const onSubmit = async (data: InterventionFormData) => {
    setIsSubmitting(true);

    try {
      // Validation pour les techniciens : ne peuvent créer que dans leur base
      if (user?.role === 'technicien' && data.baseId !== user.baseId) {
        toast({
          title: 'Erreur',
          description: 'Vous ne pouvez créer des interventions que dans votre base.',
          variant: 'destructive',
        });
        setIsSubmitting(false);
        return;
      }

      if (canChooseBase && !boatBaseId && !data.baseId && !workingBaseId) {
        toast({
          title: 'Base manquante',
          description: "Choisissez un bateau ou la base de l'intervention.",
          variant: 'destructive',
        });
        setIsSubmitting(false);
        return;
      }

      if (!requiresApproval && interventionParts.some(p => !p.id && p.stockItemId && p.availableQuantity !== undefined && p.quantity > p.availableQuantity)) {
        toast({
          title: "Stock insuffisant",
          description: "La quantité demandée dépasse le stock disponible",
          variant: "destructive"
        });
        setIsSubmitting(false);
        return;
      }

      console.log('Intervention form data:', data);
      
      const interventionData = {
        title: data.title,
        description: data.description || null,
        boat_id: data.boatId || null,
        technician_id: user?.role === 'technicien' ? user.id : data.technicianId || null,
        status: data.status as 'scheduled' | 'in_progress' | 'completed' | 'cancelled',
        scheduled_date: data.scheduledDate,
        completed_date: data.status === 'completed' ? getLocalDateString(user?.timezone) : null,
        base_id: boatBaseId || data.baseId || (canChooseBase ? workingBaseId : '') || null,
        intervention_type: data.interventionType
      };

      console.log('Intervention data to be sent:', interventionData);

      let interventionId: string;

      if (intervention && intervention.id && intervention.id.trim() !== '') {
        // Update existing intervention
        const { error } = await supabase
          .from('interventions')
          .update(interventionData)
          .eq('id', intervention.id);

        if (error) throw error;
        interventionId = intervention.id;

      } else {
        // Create new intervention
        const { data: newIntervention, error } = await supabase
          .from('interventions')
          .insert(interventionData)
          .select()
          .single();

        if (error) {
          console.error('Error creating intervention:', error);
          throw error;
        }
        
        console.log('New intervention created:', newIntervention);
        interventionId = newIntervention.id;
      }

      const { error: savePartsError } = await supabase.rpc('save_intervention_parts', {
        p_intervention_id: interventionId,
        p_parts: interventionParts.map(part => ({
          id: part.id || null, stock_item_id: part.stockItemId || null,
          component_id: part.componentId || null, part_name: part.partName,
          quantity: part.quantity, unit_cost: part.unitCost, notes: part.notes || null,
        })),
      });
      if (savePartsError) throw savePartsError;

      // Envoyer une notification au technicien si assigné
      if (data.technicianId && (!isEditMode || intervention?.technicianId !== data.technicianId)) {
        try {
          const selectedBoat = boats.find(b => b.id === data.boatId);
          const boatName = selectedBoat ? `${selectedBoat.name} - ${selectedBoat.model}` : 'Bateau non spécifié';
          
          createNotification({
            user_id: data.technicianId,
            type: 'intervention_assigned',
            title: 'Nouvelle intervention assignée',
            message: `Une intervention "${data.title}" vous a été assignée pour le ${boatName}. Date prévue: ${formatDateSafe(data.scheduledDate, user?.timezone)}`,
            data: {
              intervention_id: interventionId,
              boat_id: data.boatId,
              scheduled_date: data.scheduledDate,
              title: data.title
            }
          });
        } catch (notificationError) {
          console.error('Erreur lors de l\'envoi de la notification:', notificationError);
          // Ne pas faire échouer l'intervention pour une erreur de notification
        }
      }

      // Nettoyer le brouillon après succès
      clearSavedData();

      toast({
        title: isEditMode ? "Intervention modifiée" : "Intervention créée",
        description: isEditMode
          ? "L'intervention a été mise à jour avec succès."
          : "La nouvelle intervention a été programmée."
      });

      onClose();
    } catch (error) {
      console.error('Error saving intervention:', error);
      toast({
        title: "Erreur",
        description: (error as { message?: string }).message || "Impossible de sauvegarder l'intervention.",
        variant: "destructive"
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleClose = async () => {
    const reservationIds = interventionParts
      .filter(p => p.reservationId && !p.id)
      .map(p => p.reservationId as string);
    // Stock reservations cleanup removed
    
    // Ne PAS nettoyer le brouillon lors de la fermeture
    // Les données seront préservées pour une réouverture ultérieure
    // Le nettoyage est fait uniquement après succès de l'envoi
    
    form.reset();
    setInterventionParts([]);
    onClose();
  };

  return (
    <Dialog open={isOpen} onOpenChange={handleClose}>
      <DialogContent className="w-[95vw] sm:max-w-[600px] max-h-[90vh] overflow-y-auto mx-auto" aria-describedby="intervention-dialog-description">
        <DialogHeader>
          <DialogTitle>
            {isEditMode ? 'Modifier l\'intervention' : 'Nouvelle intervention'}
          </DialogTitle>
          <p id="intervention-dialog-description" className="text-sm text-muted-foreground">
            {isEditMode ? 'Modifier les détails de l\'intervention existante' : 'Créer une nouvelle intervention de maintenance'}
          </p>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6">
            <FormField
              control={form.control}
              name="title"
              rules={{ required: "Le titre est requis" }}
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Titre de l'intervention *</FormLabel>
                  <FormControl>
                    <Input placeholder="Révision moteur..." {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="description"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Description</FormLabel>
                  <FormControl>
                    <Textarea 
                      placeholder="Détails de l'intervention..."
                      rows={3}
                      {...field} 
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <FormField
                control={form.control}
                name="boatId"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Bateau</FormLabel>
                    <Select onValueChange={field.onChange} value={field.value}>
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue placeholder="Sélectionner un bateau" />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {boats.filter(boat => boat.id && boat.id.trim() !== '').map((boat) => (
                          <SelectItem key={boat.id} value={boat.id}>
                            {boat.name} - {boat.model}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {needsBaseChoice && (
                      <WorkingBaseSelect label="Base de l'intervention" className="pt-1" />
                    )}
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="technicianId"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Technicien</FormLabel>
                    <Select onValueChange={field.onChange} value={field.value}>
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue placeholder="Assigner un technicien" />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {technicians.filter(tech => tech.id && tech.id.trim() !== '').map((tech) => (
                          <SelectItem key={tech.id} value={tech.id}>
                            {tech.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <FormField
                control={form.control}
                name="interventionType"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Type d'intervention</FormLabel>
                    <Select onValueChange={field.onChange} value={field.value}>
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue placeholder="Type d'intervention" />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        <SelectItem value="preventive">Préventive</SelectItem>
                        <SelectItem value="corrective">Corrective</SelectItem>
                        <SelectItem value="emergency">Urgence</SelectItem>
                        <SelectItem value="inspection">Inspection</SelectItem>
                        <SelectItem value="repair">Réparation</SelectItem>
                        <SelectItem value="maintenance">Maintenance</SelectItem>
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="status"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Statut</FormLabel>
                    <Select onValueChange={field.onChange} value={field.value}>
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue placeholder="Sélectionner un statut" />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        <SelectItem value="scheduled">Programmée</SelectItem>
                        <SelectItem value="in_progress">En cours</SelectItem>
                        <SelectItem value="completed">Terminée</SelectItem>
                        <SelectItem value="cancelled">Annulée</SelectItem>
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="scheduledDate"
                rules={{ required: "La date est requise" }}
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Date programmée *</FormLabel>
                    <FormControl>
                      <Input type="date" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            <InterventionPartsManager
              parts={interventionParts}
              onPartsChange={setInterventionParts}
              disabled={isSubmitting || (isEditMode && (partsLoading || partsError))}
              boatId={form.watch('boatId')}
              baseId={selectedBaseId}
              requiresApproval={requiresApproval}
            />

            <div className="flex justify-end space-x-3 pt-4">
              <Button
                type="button"
                variant="outline"
                onClick={handleClose}
                disabled={isSubmitting}
              >
                Annuler
              </Button>
              <Button
                type="submit"
                disabled={isSubmitting || (isEditMode && (partsLoading || partsError))}
                className="bg-marine-600 hover:bg-marine-700"
              >
                {isSubmitting ? 'Sauvegarde...' : (isEditMode ? 'Modifier' : 'Créer')}
              </Button>
            </div>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}