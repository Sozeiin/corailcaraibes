import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Users, Edit, Save, X, Mail, User, Building, Trash2, Settings } from 'lucide-react';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from '@/components/ui/alert-dialog';
import { UserPermissions } from './UserPermissions';
import { UserCreationDialog } from './UserCreationDialog';
import { supabase } from '@/integrations/supabase/client';
import { useToast } from '@/hooks/use-toast';
import { Switch } from '@/components/ui/switch';
import { useAuth } from '@/contexts/AuthContext';
import { loadCatalogCreationPermission, saveCatalogCreationPermission } from '@/lib/catalogPermission';

interface UserFormProps {
  user: any;
  bases: Array<{ id: string; name: string }>;
  onSave: (data: any) => void;
  onCancel: () => void;
  isSaving: boolean;
}

function UserForm({ user, bases, onSave, onCancel, isSaving }: UserFormProps) {
  const [formData, setFormData] = useState({
    name: user.name || '',
    email: user.email || '',
    role: user.role || 'technicien',
    base_id: user.base_id || '',
    canCreateArticles: false,
  });

  React.useEffect(() => {
    void loadCatalogCreationPermission(user.id)
      .then((granted) => setFormData((current: any) => ({ ...current, canCreateArticles: granted })))
      .catch(() => undefined);
  }, [user.id]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave(formData);
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <Label htmlFor="name">Nom *</Label>
          <Input
            id="name"
            value={formData.name}
            onChange={(e) => setFormData({ ...formData, name: e.target.value })}
            required
          />
        </div>
        <div>
          <Label htmlFor="email">Email *</Label>
          <Input
            id="email"
            type="email"
            value={formData.email}
            onChange={(e) => setFormData({ ...formData, email: e.target.value })}
            required
            disabled
          />
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <Label htmlFor="role">Rôle *</Label>
          <Select value={formData.role} onValueChange={(value) => setFormData({ ...formData, role: value })}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="technicien">Technicien</SelectItem>
              <SelectItem value="chef_base">Chef de base</SelectItem>
              <SelectItem value="administratif">Administratif</SelectItem>
              <SelectItem value="direction">Direction</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div>
          <Label htmlFor="base">Base</Label>
          <Select
            value={formData.base_id}
            onValueChange={(value) => setFormData({ ...formData, base_id: value })}
            disabled={formData.role === 'direction'}
          >
            <SelectTrigger>
              <SelectValue placeholder="Sélectionner une base" />
            </SelectTrigger>
            <SelectContent>
              {bases.map((base) => (
                <SelectItem key={base.id} value={base.id}>
                  {base.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="flex items-start justify-between gap-4 rounded-md border p-3">
        <div>
          <Label htmlFor="can-create-articles">Autoriser la création d'articles dans le catalogue</Label>
          <p className="text-xs text-muted-foreground">La Direction a toujours ce droit.</p>
        </div>
        <Switch
          id="can-create-articles"
          checked={formData.role === 'direction' || formData.canCreateArticles}
          disabled={formData.role === 'direction' || isSaving}
          onCheckedChange={(checked) => setFormData({ ...formData, canCreateArticles: checked })}
        />
      </div>

      <div className="flex gap-2">
        <Button type="submit" disabled={isSaving}>
          <Save className="h-4 w-4 mr-2" />
          {isSaving ? 'Enregistrement...' : 'Sauvegarder'}
        </Button>
        <Button type="button" variant="outline" onClick={onCancel} disabled={isSaving}>
          <X className="h-4 w-4 mr-2" />
          Annuler
        </Button>
      </div>
    </form>
  );
}

export function UserSettings() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { user: currentUser } = useAuth();
  const [editingUser, setEditingUser] = useState<any>(null);
  const [expandedPermissions, setExpandedPermissions] = useState<string | null>(null);
  const [createDialogOpen, setCreateDialogOpen] = useState(false);

  const { data: users = [], isLoading } = useQuery({
    queryKey: ['users'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('profiles')
        .select(`
          *,
          bases(name)
        `)
        .order('name');
      
      if (error) throw error;
      return data;
    }
  });

  const { data: bases = [] } = useQuery({
    queryKey: ['bases'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('bases')
        .select('id, name')
        .order('name');
      
      if (error) throw error;
      return data;
    }
  });

  const updateMutation = useMutation({
    mutationFn: async ({ id, data }: { id: string; data: any }) => {
      const { canCreateArticles, ...profileData } = data;
      const { error } = await supabase
        .from('profiles')
        .update(profileData)
        .eq('id', id);
      
      if (error) throw error;
      if (profileData.role !== 'direction') await saveCatalogCreationPermission(id, canCreateArticles === true, currentUser?.id);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['users'] });
      setEditingUser(null);
      toast({
        title: "Utilisateur modifié",
        description: "Les informations de l'utilisateur ont été mises à jour."
      });
    },
    onError: (error: any) => {
      toast({
        title: "Erreur",
        description: error?.message || "Impossible de modifier l'utilisateur.",
        variant: "destructive"
      });
    }
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase
        .rpc('delete_user_cascade' as any, { user_id_param: id });
      
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['users'] });
      toast({
        title: "Utilisateur supprimé",
        description: "L'utilisateur a été supprimé avec succès."
      });
    },
    onError: (error: any) => {
      let description = "Impossible de supprimer l'utilisateur.";
      
      if (error.message?.includes('policy')) {
        description = "Vous n'avez pas les permissions nécessaires pour supprimer cet utilisateur.";
      } else if (error.message?.includes('foreign key')) {
        description = "Impossible de supprimer cet utilisateur car il a des données associées.";
      } else if (error.message) {
        description = error.message;
      }
      
      toast({
        title: "Erreur de suppression",
        description,
        variant: "destructive"
      });
    }
  });

  const handleSave = (userData: any) => {
    updateMutation.mutate({ id: editingUser.id, data: userData });
  };

  const handleDelete = (id: string) => {
    deleteMutation.mutate(id);
  };

  const getRoleBadgeVariant = (role: string) => {
    switch (role) {
      case 'direction':
        return 'default';
      case 'chef_base':
        return 'secondary';
      case 'administratif':
        return 'destructive';
      case 'technicien':
        return 'outline';
      default:
        return 'outline';
    }
  };

  const getRoleLabel = (role: string) => {
    switch (role) {
      case 'direction':
        return 'Direction';
      case 'chef_base':
        return 'Chef de base';
      case 'administratif':
        return 'Administratif';
      case 'technicien':
        return 'Technicien';
      default:
        return role;
    }
  };

  if (isLoading) {
    return <div>Chargement des utilisateurs...</div>;
  }

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center">
        <h3 className="text-lg font-semibold">Gestion des utilisateurs</h3>
        <Button onClick={() => setCreateDialogOpen(true)}>
          <Users className="h-4 w-4 mr-2" />
          Créer un utilisateur
        </Button>
      </div>

      <div className="grid gap-4">
        {users.map((user) => (
          <Card key={user.id}>
            <CardContent className="p-6">
              {editingUser?.id === user.id ? (
                <UserForm
                  user={user}
                  bases={bases}
                  onSave={handleSave}
                  onCancel={() => setEditingUser(null)}
                  isSaving={updateMutation.isPending}
                />
              ) : (
                <div className="space-y-4">
                  <div className="flex justify-between items-start">
                    <div>
                      <h4 className="text-lg font-semibold flex items-center gap-2">
                        <User className="h-5 w-5" />
                        {user.name}
                      </h4>
                      <div className="mt-2 space-y-2">
                        <div className="flex items-center gap-2 text-sm text-muted-foreground">
                          <Mail className="h-4 w-4" />
                          {user.email}
                        </div>
                        <div className="flex items-center gap-3">
                          <Badge variant={getRoleBadgeVariant(user.role)}>
                            {getRoleLabel(user.role)}
                          </Badge>
                          {user.bases && (
                            <div className="flex items-center gap-2 text-sm text-muted-foreground">
                              <Building className="h-4 w-4" />
                              {user.bases.name}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setEditingUser(user)}
                      >
                        <Edit className="h-4 w-4 mr-2" />
                        Modifier
                      </Button>
                      
                      {user.role === 'technicien' && (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setExpandedPermissions(
                            expandedPermissions === user.id ? null : user.id
                          )}
                        >
                          <Settings className="h-4 w-4 mr-2" />
                          Permissions
                        </Button>
                      )}
                      <AlertDialog>
                        <AlertDialogTrigger asChild>
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={deleteMutation.isPending}
                          >
                            <Trash2 className="h-4 w-4 mr-2" />
                            Supprimer
                          </Button>
                        </AlertDialogTrigger>
                        <AlertDialogContent>
                          <AlertDialogHeader>
                            <AlertDialogTitle>Supprimer l'utilisateur</AlertDialogTitle>
                            <AlertDialogDescription>
                              Êtes-vous sûr de vouloir supprimer l'utilisateur "{user.name}" ? 
                              Cette action est irréversible et toutes les données associées à cet utilisateur seront supprimées.
                            </AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel>Annuler</AlertDialogCancel>
                            <AlertDialogAction 
                              onClick={() => handleDelete(user.id)}
                              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                            >
                              Supprimer
                            </AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    </div>
                  </div>
                </div>
              )}
              
              {expandedPermissions === user.id && (
                <div className="mt-4 pt-4 border-t">
                  <UserPermissions 
                    userId={user.id}
                    userName={user.name}
                    userRole={user.role}
                  />
                </div>
              )}
            </CardContent>
          </Card>
        ))}
      </div>

      <UserCreationDialog 
        open={createDialogOpen}
        onOpenChange={setCreateDialogOpen}
      />
    </div>
  );
}
