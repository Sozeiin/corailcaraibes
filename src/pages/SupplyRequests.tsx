import { parseDateOnly } from '@/lib/dateUtils';
import { useState, useEffect } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Plus, Package, Clock, CheckCircle, XCircle, Truck, Eye, Trash2 } from 'lucide-react';
import { SupplyRequestDialog } from '@/components/supply/SupplyRequestDialog';
import { SupplyRequestDetailsDialog } from '@/components/supply/SupplyRequestDetailsDialog';
import { SupplyRequestFilters } from '@/components/supply/SupplyRequestFilters';
import { SupplyManagementDialog } from '@/components/supply/SupplyManagementDialog';
import { SupplyRequestDeleteDialog } from '@/components/supply/SupplyRequestDeleteDialog';
import { useDeleteSupplyRequest } from '@/hooks/useSupplyRequestMutations';

export interface SupplyRequest {
  id: string;
  request_number: string;
  requested_by: string;
  base_id: string;
  boat_id?: string;
  item_name: string;
  item_reference?: string;
  description?: string;
  quantity_needed: number;
  urgency_level: string;
  urgency: string; // Alias for urgency_level for dialog compatibility
  photo_url?: string;
  status: string;
  validated_at?: string;
  validated_by?: string;
  rejection_reason?: string;
  purchase_price?: number;
  supplier_name?: string;
  tracking_number?: string;
  carrier?: string;
  shipped_at?: string;
  completed_at?: string;
  stock_item_id?: string;
  created_at: string;
  updated_at: string;
  requester?: { name: string };
  stockItem?: {
    photo_url?: string;
    supplier_reference?: string;
    brand?: string;
    supplier_name?: string;
  };
}

export default function SupplyRequests() {
  const { user } = useAuth();

  const [isCreateDialogOpen, setIsCreateDialogOpen] = useState(false);
  const [isDetailsDialogOpen, setIsDetailsDialogOpen] = useState(false);
  const [isManagementDialogOpen, setIsManagementDialogOpen] = useState(false);
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const [selectedRequest, setSelectedRequest] = useState<SupplyRequest | null>(null);
  const [activeTab, setActiveTab] = useState<'active' | 'archive'>(() => {
    const saved = sessionStorage.getItem('supply-requests-tab');
    return saved === 'archive' ? 'archive' : 'active';
  });
  const [statusFilter, setStatusFilter] = useState(() => sessionStorage.getItem('supply-requests-filter-status') || 'all');
  const [urgencyFilter, setUrgencyFilter] = useState(() => sessionStorage.getItem('supply-requests-filter-urgency') || 'all');
  const [searchTerm, setSearchTerm] = useState(() => sessionStorage.getItem('supply-requests-filter-search') || '');

  // Conserver les filtres et l'onglet actif même si la page est remontée / rechargée
  useEffect(() => {
    sessionStorage.setItem('supply-requests-tab', activeTab);
    sessionStorage.setItem('supply-requests-filter-status', statusFilter);
    sessionStorage.setItem('supply-requests-filter-urgency', urgencyFilter);
    sessionStorage.setItem('supply-requests-filter-search', searchTerm);
  }, [activeTab, statusFilter, urgencyFilter, searchTerm]);


  const deleteMutation = useDeleteSupplyRequest();

  const handleDelete = (request: SupplyRequest) => {
    setSelectedRequest(request);
    setIsDeleteDialogOpen(true);
  };

  const handleConfirmDelete = () => {
    if (selectedRequest) {
      deleteMutation.mutate(selectedRequest.id, {
        onSuccess: () => {
          setIsDeleteDialogOpen(false);
          setSelectedRequest(null);
        },
      });
    }
  };

  const canDelete = (request: SupplyRequest) => {
    // Direction can delete any request
    if (user?.role === 'direction') return true;

    // Users can delete their own pending requests
    if (request.requested_by === user?.id && request.status === 'pending') return true;

    // Chef_base can delete pending requests in their base
    if (user?.role === 'chef_base' && request.base_id === user?.baseId && request.status === 'pending') return true;

    return false;
  };

  // Fetch supply requests
  const { data: requests = [], isLoading, refetch, error } = useQuery({
    queryKey: ['supply-requests', activeTab, statusFilter, urgencyFilter, searchTerm, user?.baseId],
    queryFn: async () => {
      console.log('Fetching supply requests for user:', { role: user?.role, baseId: user?.baseId, activeTab });

      try {
        // Simplified query - remove boat join since there's no foreign key relationship
        let query = supabase
          .from('supply_requests')
          .select('*')
          .order('created_at', { ascending: false });

        // Apply base filter for non-direction users
        if (user?.role !== 'direction' && user?.baseId) {
          query = query.eq('base_id', user.baseId);
          console.log('Filtering by base_id:', user.baseId);
        }

        // Archive = completed only; Active = everything except completed
        if (activeTab === 'archive') {
          query = query.eq('status', 'completed');
        } else {
          query = query.neq('status', 'completed');

          // Apply status filter only in active tab
          if (statusFilter !== 'all') {
            query = query.eq('status', statusFilter);
          }
        }

        // Apply urgency filter
        if (urgencyFilter !== 'all') {
          query = query.eq('urgency_level', urgencyFilter);
        }

        // Apply search filter
        if (searchTerm) {
          query = query.or(`item_name.ilike.%${searchTerm}%,request_number.ilike.%${searchTerm}%,description.ilike.%${searchTerm}%`);
        }

        const { data: requests, error } = await query;

        if (error) {
          console.error('Error fetching supply requests:', error);
          throw error;
        }

        console.log('Raw supply requests fetched:', requests?.length || 0);

        if (!requests || requests.length === 0) {
          return [];
        }

        // Get unique requester IDs
        const requesterIds = Array.from(
          new Set(requests.map((r) => r.requested_by).filter(Boolean))
        );

        console.log('Requester IDs found:', requesterIds);

        // Fetch profiles separately with error handling
        let requesterMap: Record<string, string> = {};
        if (requesterIds.length > 0) {
          try {
            const { data: profiles, error: profilesError } = await supabase
              .from('profiles')
              .select('id, name')
              .in('id', requesterIds);

            if (profilesError) {
              console.warn('Error fetching profiles:', profilesError);
            } else if (profiles) {
              requesterMap = Object.fromEntries(
                profiles.map((p: any) => [p.id, p.name || 'Utilisateur inconnu'])
              );
              console.log('Profiles loaded:', Object.keys(requesterMap).length);
            }
          } catch (profilesError) {
            console.warn('Failed to fetch profiles:', profilesError);
          }
        }

        // Récupérer les informations des articles de stock liés
        const stockItemIds = requests
          .map((r: any) => r.stock_item_id)
          .filter(Boolean);

        let stockItemsMap: Record<string, any> = {};
        if (stockItemIds.length > 0) {
          try {
            const { data: stockItems, error: stockError } = await supabase
              .from('stock_items')
              .select('id, photo_url, supplier_reference, brand, last_supplier_id')
              .in('id', stockItemIds);

            if (!stockError && stockItems) {
              // Récupérer les noms des fournisseurs
              const supplierIds = stockItems
                .map((s: any) => s.last_supplier_id)
                .filter(Boolean);

              let suppliersMap: Record<string, string> = {};
              if (supplierIds.length > 0) {
                const { data: suppliers } = await supabase
                  .from('suppliers')
                  .select('id, name')
                  .in('id', supplierIds);

                if (suppliers) {
                  suppliersMap = Object.fromEntries(
                    suppliers.map((s: any) => [s.id, s.name])
                  );
                }
              }

              stockItemsMap = Object.fromEntries(
                stockItems.map((s: any) => [
                  s.id,
                  {
                    photo_url: s.photo_url,
                    supplier_reference: s.supplier_reference,
                    brand: s.brand,
                    supplier_name: suppliersMap[s.last_supplier_id] || null,
                  },
                ])
              );
            }
          } catch (stockError) {
            console.warn('Failed to fetch stock items:', stockError);
          }
        }

        // Map requests with profile data, stock item data and add urgency alias
        const enrichedRequests = requests.map((r: any) => ({
          ...r,
          urgency: r.urgency_level, // Add alias for dialog compatibility
          requester: { name: requesterMap[r.requested_by] || 'Utilisateur inconnu' },
          stockItem: r.stock_item_id ? stockItemsMap[r.stock_item_id] : null,
        }));

        console.log('Final enriched requests:', enrichedRequests.length);
        return enrichedRequests;

      } catch (error) {
        console.error('Supply requests query failed:', error);
        throw error;
      }
    },
    enabled: !!user, // Only run when user is loaded
  });

  const getStatusBadgeVariant = (status: string) => {
    switch (status) {
      case 'pending': return 'secondary';
      case 'approved': return 'default';
      case 'ordered': return 'default';
      case 'shipped': return 'outline';
      case 'received': return 'outline';
      case 'completed': return 'default';
      case 'rejected': return 'destructive';
      default: return 'secondary';
    }
  };

  const getStatusIcon = (status: string) => {
    switch (status) {
      case 'pending': return <Clock className="h-4 w-4" />;
      case 'approved': return <CheckCircle className="h-4 w-4" />;
      case 'ordered': return <Package className="h-4 w-4" />;
      case 'shipped': return <Truck className="h-4 w-4" />;
      case 'received': return <Package className="h-4 w-4" />;
      case 'completed': return <CheckCircle className="h-4 w-4" />;
      case 'rejected': return <XCircle className="h-4 w-4" />;
      default: return <Clock className="h-4 w-4" />;
    }
  };

  const getUrgencyColor = (urgency: string) => {
    switch (urgency) {
      case 'low': return 'text-green-600';
      case 'normal': return 'text-blue-600';
      case 'high': return 'text-orange-600';
      case 'urgent': return 'text-red-600';
      default: return 'text-gray-600';
    }
  };

  const handleViewDetails = (request: SupplyRequest) => {
    setSelectedRequest(request);
    setIsDetailsDialogOpen(true);
  };

  const handleManage = (request: SupplyRequest) => {
    setSelectedRequest(request);
    setIsManagementDialogOpen(true);
  };

  const canCreate = ['direction', 'chef_base', 'administratif'].includes(user?.role || '');
  const canManage = user?.role === 'direction';

  const activeCount = activeTab === 'active' ? requests.length : 0;
  const archiveCount = activeTab === 'archive' ? requests.length : 0;

  const renderActiveList = () => (
    <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
      {requests.map((request) => (
        <Card key={request.id} className="hover:shadow-md transition-shadow">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <CardTitle className="text-lg">{request.request_number}</CardTitle>
              <Badge variant={getStatusBadgeVariant(request.status)} className="flex items-center gap-1">
                {getStatusIcon(request.status)}
                {request.status}
              </Badge>
            </div>
            <CardDescription className="flex items-center gap-2">
              <span className={getUrgencyColor(request.urgency_level)}>
                ●
              </span>
              {request.urgency_level} priority
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <h4 className="font-medium">{request.item_name}</h4>
              {request.item_reference && (
                <p className="text-sm text-muted-foreground">Réf: {request.item_reference}</p>
              )}
              <p className="text-sm text-muted-foreground">Qté: {request.quantity_needed}</p>
            </div>

            {request.description && (
              <p className="text-sm text-muted-foreground line-clamp-2">
                {request.description}
              </p>
            )}

            <div className="text-xs text-muted-foreground">
              Demandé par: {request.requester?.name || 'N/A'}
            </div>

            <div className="text-xs text-muted-foreground">
              {parseDateOnly(request.created_at).toLocaleDateString('fr-FR')}
            </div>

            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => handleViewDetails(request)}
                className="flex-1"
              >
                <Eye className="h-3 w-3 mr-1" />
                Voir
              </Button>
              {canManage && (
                <Button
                  variant="default"
                  size="sm"
                  onClick={() => handleManage(request)}
                  className="flex-1"
                >
                  Gérer
                </Button>
              )}
              {canDelete(request) && (
                <Button
                  variant="destructive"
                  size="sm"
                  onClick={() => handleDelete(request)}
                >
                  <Trash2 className="h-3 w-3" />
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  );

  const renderArchiveList = () => (
    <div className="rounded-md border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Date</TableHead>
            <TableHead>Nom de la demande</TableHead>
            <TableHead>Créateur</TableHead>
            <TableHead className="w-24 text-right">Action</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {requests.map((request) => (
            <TableRow key={request.id}>
              <TableCell>{parseDateOnly(request.created_at).toLocaleDateString('fr-FR')}</TableCell>
              <TableCell className="font-medium">{request.item_name}</TableCell>
              <TableCell>{request.requester?.name || 'N/A'}</TableCell>
              <TableCell className="text-right">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => handleViewDetails(request)}
                >
                  <Eye className="h-3 w-3 mr-1" />
                  Voir
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );

  return (
    <div className="container mx-auto p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Demandes d'approvisionnement</h1>
          <p className="text-muted-foreground">
            Gérez toutes les demandes d'approvisionnement et suivez leur statut
          </p>
        </div>

        {canCreate && activeTab === 'active' && (
          <Button onClick={() => setIsCreateDialogOpen(true)}>
            <Plus className="h-4 w-4 mr-2" />
            Nouvelle demande
          </Button>
        )}
      </div>

      <Tabs value={activeTab} onValueChange={(value) => setActiveTab(value as 'active' | 'archive')}>
        <TabsList className="w-full sm:w-auto">
          <TabsTrigger value="active">
            Demandes en cours {activeCount > 0 && `(${activeCount})`}
          </TabsTrigger>
          <TabsTrigger value="archive">
            Archive {archiveCount > 0 && `(${archiveCount})`}
          </TabsTrigger>
        </TabsList>

        <div className="mt-4">
          <SupplyRequestFilters
            statusFilter={statusFilter}
            onStatusFilterChange={setStatusFilter}
            urgencyFilter={urgencyFilter}
            onUrgencyFilterChange={setUrgencyFilter}
            searchTerm={searchTerm}
            onSearchTermChange={setSearchTerm}
            showStatusFilter={activeTab === 'active'}
          />
        </div>

        <TabsContent value="active" className="mt-4">
          {isLoading ? (
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {[...Array(6)].map((_, i) => (
                <Card key={i} className="animate-pulse">
                  <CardHeader>
                    <div className="h-4 bg-muted rounded w-3/4" />
                    <div className="h-3 bg-muted rounded w-1/2" />
                  </CardHeader>
                  <CardContent>
                    <div className="space-y-2">
                      <div className="h-3 bg-muted rounded" />
                      <div className="h-3 bg-muted rounded w-2/3" />
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          ) : (
            renderActiveList()
          )}

          {requests.length === 0 && !isLoading && (
            <Card>
              <CardContent className="text-center py-8">
                <Package className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
                <h3 className="text-lg font-medium mb-2">Aucune demande trouvée</h3>
                <p className="text-muted-foreground mb-4">
                  {canCreate ? "Créez votre première demande d'approvisionnement" : "Aucune demande ne correspond à vos critères"}
                </p>
                {canCreate && (
                  <Button onClick={() => setIsCreateDialogOpen(true)}>
                    <Plus className="h-4 w-4 mr-2" />
                    Nouvelle demande
                  </Button>
                )}
              </CardContent>
            </Card>
          )}
        </TabsContent>

        <TabsContent value="archive" className="mt-4">
          {isLoading ? (
            <div className="rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Date</TableHead>
                    <TableHead>Nom de la demande</TableHead>
                    <TableHead>Créateur</TableHead>
                    <TableHead className="w-24 text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {[...Array(4)].map((_, i) => (
                    <TableRow key={i}>
                      <TableCell><div className="h-4 bg-muted rounded w-24" /></TableCell>
                      <TableCell><div className="h-4 bg-muted rounded w-48" /></TableCell>
                      <TableCell><div className="h-4 bg-muted rounded w-32" /></TableCell>
                      <TableCell className="text-right"><div className="h-8 bg-muted rounded w-20 ml-auto" /></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          ) : (
            renderArchiveList()
          )}

          {requests.length === 0 && !isLoading && (
            <Card>
              <CardContent className="text-center py-8">
                <Package className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
                <h3 className="text-lg font-medium mb-2">Aucune archive</h3>
                <p className="text-muted-foreground">
                  Aucune demande terminée ne correspond à vos critères
                </p>
              </CardContent>
            </Card>
          )}
        </TabsContent>
      </Tabs>

      <SupplyRequestDialog
        isOpen={isCreateDialogOpen}
        onClose={() => setIsCreateDialogOpen(false)}
        onSuccess={() => {
          refetch();
          setIsCreateDialogOpen(false);
        }}
      />

      <SupplyRequestDetailsDialog
        isOpen={isDetailsDialogOpen}
        onClose={() => setIsDetailsDialogOpen(false)}
        request={selectedRequest}
      />

      <SupplyManagementDialog
        isOpen={isManagementDialogOpen}
        onClose={() => setIsManagementDialogOpen(false)}
        request={selectedRequest}
        onSuccess={() => {
          refetch();
          setIsManagementDialogOpen(false);
        }}
      />

      <SupplyRequestDeleteDialog
        open={isDeleteDialogOpen}
        onOpenChange={setIsDeleteDialogOpen}
        request={selectedRequest}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
