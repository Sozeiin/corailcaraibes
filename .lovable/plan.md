# Liste des bateaux complète + historique des checks dans la fiche client

## 1. Menu déroulant des bateaux (check-in / check-out)
- La liste déroulante est actuellement limitée à la hauteur du bouton (environ 3 noms visibles, sans défilement).
- Correction : la liste prend sa hauteur naturelle, avec défilement quand il y a beaucoup de bateaux.
- La correction s'applique à toutes les listes déroulantes de l'application.

## 2. Historique des check-in / check-out dans la fiche client
Dans le fichier client (bouton « œil » et fiche détaillée), un volet « Check-in / Check-out » liste, du plus récent au plus ancien :
- un badge Check-in ou Check-out
- le nom et le modèle du bateau
- les dates du séjour (début – fin)
- la date et l'heure du check (signature)
- le technicien et le statut de la fiche

## Détails techniques
- `src/components/ui/select.tsx` : retirer `h-[var(--radix-select-trigger-height)]` du Viewport, garder `max-h` + `overflow-y-auto` sur le contenu.
- Nouveau composant `CustomerChecksHistory.tsx` :
  - lire `administrative_checkin_forms` par `customer_id` (dates prévues, `rental_id`, bateau).
  - lire `boat_checklists` (checkin/checkout) liés via `rental_id`, plus repli par bateau + `customer_name` + période pour les check-out sans `rental_id`.
  - jointure `boats(name, model)` et technicien via FK explicite.
  - dates affichées avec `formatDateSafe`.
- Intégration dans `CustomerHistory.tsx` et `CustomerDialog.tsx`.
- Aucune modification de base de données.
