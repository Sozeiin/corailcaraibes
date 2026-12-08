# Sortie de pièces par les techniciens, validée par le chef de base

## Objectif
Un technicien de Guadeloupe ajoute les pièces qu'il utilise sur une intervention, qu'elle soit planifiée ou non, sans être bloqué. Ces pièces restent **en attente** : le stock ne baisse pas encore. Le chef de base les vérifie, puis valide ou refuse. Le stock de la base baisse seulement au moment de la validation.

## Ce qui existe aujourd'hui (vérifié)
- Ajouter une pièce à une intervention, au scan ou à la main, retire **tout de suite** 1 unité du stock et enregistre une sortie de stock.
- Une pièce d'intervention n'a aucun statut (en attente ou validée).
- Le calcul de la quantité disponible tient déjà compte des réservations de stock.

## Parcours technicien
1. Il ouvre son intervention, ou en crée une non planifiée.
2. Dans « Pièces utilisées », il recherche ou scanne les pièces du stock de sa base et indique la quantité.
3. Chaque pièce affiche le badge « En attente de validation ». Il peut terminer l'intervention normalement.
4. Tant que la pièce n'est pas validée, il peut la modifier ou la retirer.

## Parcours chef de base
1. Nouvel écran « Sorties de pièces à valider » (accessible depuis Stock et Maintenance, avec un compteur) qui regroupe les pièces en attente par intervention : bateau, technicien, date, pièce, quantité, stock actuel.
2. Pour chaque ligne ou pour toute l'intervention, il peut : **Valider** (le stock baisse et une sortie est enregistrée, à son nom), **Modifier la quantité** puis valider, ou **Refuser** avec un motif (la pièce sort de l'intervention et rien ne change dans le stock).
3. Le technicien reçoit une notification si une pièce est refusée.
4. Le chef de base reçoit une notification lorsqu'un technicien ajoute des pièces.

## Pendant l'attente
- Les pièces en attente sont **réservées** : elles comptent dans la quantité disponible, pour éviter qu'elles soient promises deux fois, mais la quantité en stock ne change pas.
- Si le stock est insuffisant au moment de la validation, un avertissement s'affiche ; le chef de base décide quand même.

## Détails techniques
- Migration sur `intervention_parts` : ajout de `approval_status` (`pending`/`approved`/`rejected`, défaut `pending` pour les nouvelles lignes ; les lignes existantes passent en `approved`), `approved_by`, `approved_by_name`, `approved_at` et `rejection_reason`.
- Fonctions `approve_intervention_part(part_id, quantity)` et `reject_intervention_part(part_id, reason)`, en SECURITY DEFINER avec un `search_path` fixe. Elles vérifient le rôle (chef_base de la même base, administratif ou direction), décrémentent `stock_items` et insèrent `stock_movements` dans une seule transaction, avec un verrou sur la ligne pour empêcher une double validation.
- `InterventionPartsManager.tsx` : on supprime le décrément immédiat, le scan compris. L'ajout ne fait qu'insérer la pièce avec le statut `pending`.
- Le calcul du disponible (ligne ~69) soustrait aussi les pièces `pending`.
- RLS : le technicien peut modifier ou supprimer ses pièces seulement quand elles sont `pending` ; un trigger empêche un non-chef de changer `approval_status`.
- Un trigger crée une notification au chef de base à l'insertion, puis une notification au technicien en cas de refus.
- Nouveau composant `PendingPartsApproval.tsx`, branché sur les pages Stock et Maintenance.
- Les historiques de pièces du bateau et les analyses de stock ne comptent que les pièces `approved`.
- Mémoire : enregistrer la règle « pièces d'intervention technicien = en attente jusqu'à la validation par le chef de base ».

## Périmètre
- Seule la Base Guadeloupe est concernée. Dans les autres bases, la pièce continue de sortir du stock tout de suite, comme aujourd'hui.
- Les pièces ajoutées par un chef de base, l'administratif ou la direction sont validées automatiquement.
- Techniquement, le statut `pending` s'applique seulement quand l'intervention appartient à la base Guadeloupe et que l'auteur a le rôle technicien. Le cas Guadeloupe est repéré par le nom de la base, réglé une seule fois dans la fonction.
