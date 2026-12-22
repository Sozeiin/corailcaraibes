# Validation des pièces — Guadeloupe
- [x] Sécuriser attente, réservation et validation atomique en base.
- [x] Permettre saisie et modification des pièces aux techniciens Guadeloupe.
- [x] Ajouter les sorties à valider dans Stock et Maintenance.
- [x] Filtrer historiques et analyses sur les sorties validées.
- [x] Tester permissions, quantités et double validation en base ; parcours visuel testé avec données fictives.
- [ ] Vérifier sur les comptes réels : bloqué par l’absence de connexion de test à ce Supabase externe.

# Fiches articles et emplacements
- [x] Corriger l’ajout d’une base pour conserver la fiche produit unique ; tests unitaires réussis.
- [x] Restreindre modification/suppression au profil Direction uniquement ; tests de droits et de synchronisation en base réussis.
- [ ] Vérifier ajout, modification et suppression avec un compte réel : connexion de test indisponible sur ce Supabase externe.

# Étiquettes de stock en masse
- [x] Ajouter la sélection multiple dans les vues Direction et par base, y compris mobile.
- [x] Ajouter les quantités réglables (1 par défaut) et les planches A4 de 8 étiquettes.
- [x] Tester la répétition, la pagination et le PDF généré ; parcours connecté indisponible sur ce Supabase externe.

# Catalogue indépendant des bases
- [x] Sécuriser permission individuelle de création et stocks locaux ; préserver les photos.
- [x] Afficher tout le catalogue et permettre la mise en stock locale.
- [x] Ajouter le choix de base au scanner Direction et reconnaître le catalogue.
- [x] Ajouter la permission à la création et modification des utilisateurs.
- [x] Tester les droits et l’isolation des bases en base de données.
- [ ] Vérifier le parcours connecté : connexion de test indisponible sur ce Supabase externe.

# Noms des moteurs
- [x] Partager les noms configurés avec le côté explicite et l’ordre bâbord, tribord, génératrice.
- [x] Vérifier les noms personnalisés, les historiques et la finalisation de maintenance avec des données simulées ; 29 tests réussis.

# Relevés moteur des checks
- [x] Conserver le cadre et identifier les absences ou relevés illisibles.
- [x] Sauvegarder les heures avec la fiche et contrôler la mise à jour du bateau.
- [x] Reprendre les commentaires explicites à l’affichage, sans modifier les heures historiques.
- [x] Tester les règles et les écrans avec données simulées : 29 tests, 4 affichages et sauvegardes acceptée/refusée.
- [ ] Vérifier sur un compte réel : connexion de test indisponible sur ce Supabase externe.
