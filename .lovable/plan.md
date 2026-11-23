# Dossier PDF complet avec certificat de signature électronique

## Objectif
Chaque check-in / check-out signé produit automatiquement un dossier unique contenant l'état des lieux complet ET le certificat de signature électronique en dernière page (même format que les dossiers Lasserand).

## Contenu du dossier
1. En-tête : base, bateau (nom, modèle, n° série), client, type (check-in / check-out), dates de location.
2. Relevés : heures moteurs bâbord / tribord / générateur.
3. Tous les points de contrôle détaillés par catégorie (statut, notes, photos).
4. Remarques générales et signatures dessinées.
5. **Certificat de signature électronique** (page dédiée) :
   - identité du technicien et du client ;
   - horodatage de chaque signature : heure locale de la base (Guadeloupe / Martinique / Métropole), heure UTC à la milliseconde, valeur machine ;
   - écart entre les deux signatures ;
   - empreinte numérique (SHA-256) de chaque signature et du dossier ;
   - identifiant de la checklist et de la fiche, date d'émission du certificat.

## Où l'utilisateur le retrouve
- Bouton « Télécharger le dossier PDF » dans l'historique des checklists du bateau (remplace le rapport actuel).
- Le rapport envoyé par email au client après signature contient le même dossier (certificat inclus).
- Disponible pour les anciens check-in / check-out déjà signés.

## Détails techniques
- Étendre `supabase/functions/generate-checklist-pdf` : ajouter la section certificat (page-break), heures moteurs, empreintes calculées via `crypto.subtle` (SHA-256 sur le contenu des signatures), fuseau selon la base (réutiliser `fmtDateTimeInTz` de send-checklist-report).
- Vérifier l'appel depuis `BoatChecklistHistory.tsx` et proposer le téléchargement ; faire réutiliser ce gabarit par `send-checklist-report`.
- Signatures privées : URLs signées côté fonction.
- Aucun changement de base de données (`signature_date`, `customer_signature_date` existent déjà).
- Test : générer le dossier d'une checklist signée récente et vérifier visuellement chaque page.
