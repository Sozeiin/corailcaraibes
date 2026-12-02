# Intégration Corail Caraïbes (Marevo Maintenance) ↔ Marevo Booking

## 1. Principes

- **Base URL** : `https://gdhiiynmlokocelkqsiz.supabase.co/functions/v1`
- **Authentification entrante** : clé métier Corail (`cc_…`) ou clé privée Marevo (`mk_…`), acceptée dans
  l'en-tête `x-api-key` (ou `x-webhook-secret`, `Authorization: Bearer …`), dans n'importe quel paramètre
  d'URL (`?token=…`) ou dans le body (`token` / `api_key` / `corail_api_key`).
  La clé porte le tenant : l'isolation société est automatique (`marevo_integration_config.marevo_tenant_id`).
- **Format** : JSON, `Content-Type: application/json`. CORS ouvert, `OPTIONS` supporté.
- **Fuseau** : dates de location en `YYYY-MM-DD`, horodatages ISO 8601 UTC.
- Chaque appel est journalisé dans `marevo_sync_log`.

### Créer une clé
Corail → connexion en rôle `direction` → **Paramètres → Marevo** → « Générer la clé API ».
La clé complète (`cc_…`) y reste consultable ; on y renseigne aussi l'URL/clé Marevo pour le sens sortant.

### Codes d'erreur

| Code | Signification |
| --- | --- |
| 400 | Champs manquants / dates invalides / aucune base configurée |
| 401 | Clé absente, inconnue ou révoquée |
| 403 | `tenant_id` différent de la config |
| 404 | Nom de fonction inexistant |
| 500 | `{ error, details }` |

## 2. ENTRANT — `POST /create-checkin-from-booking`

Crée (ou met à jour) la fiche check-in administrative à partir d'une réservation, en statut `ready`.
Enchaînement : clé → parsing → validation → base → client → bateau → dédoublonnage (`marevo_booking_id`) → insertion.

Alias acceptés (top-level ou dans `data`) :

| Champ canonique | Requis | Alias |
| --- | --- | --- |
| `customer_first_name` | oui | `first_name`, `firstName`, `customerFirstName`, `end_client_first_name` |
| `customer_last_name` | oui | `last_name`, `lastName`, `customerLastName`, `end_client_last_name` |
| `customer_email` | non | `email`, `customerEmail`, `end_client_email` |
| `customer_phone` | non | `phone`, `phone_number`, `phoneNumber`, `customerPhone` |
| `planned_start_date` | oui | `start_date`, `startDate`, `checkin_date`, `rental_start` |
| `planned_end_date` | oui | `end_date`, `endDate`, `checkout_date`, `rental_end` |
| `boat_name` | non | `boat`, `boatName`, `boat_model`, `vessel_name`, `vessel` |
| `boat_external_id` | non | `external_boat_id`, `externalBoatId`, `boat_id`, `boatId` |
| `base_name` | non | `base`, `baseName`, `location`, `location_name` |
| `rental_notes` | non | `notes`, `internal_notes` |
| `special_instructions` | non | `special_requests`, `instructions` |
| `booking_id` | non | `external_id`, `booking_reference`, `reference` |

Réponse : `{ "success": true, "checkin_form_id": "<uuid>", ... }`.
Annulation : envoyer `event: "booking.cancelled"` (ou `status` contenant `cancel`) avec le `booking_id`.

### Alias d'endpoints déployés
`create-checkin-from-booking`, `marevo-webhook`, `marevo-booking-webhook`, `marevo-checkin`,
`create-marevo-checkin`, `corail-checkin`, `checkin-completed`, `checkout-completed`.

## 3. ENTRANT — Flotte : `POST /sync-boats` (ou `/marevo-fleet-sync`)

```json
{ "event": "boat.sync", "boats": [{ "marevo_boat_id": "<uuid Corail>", "name": "Saphir", "status": "available" }] }
```

`marevo_boat_id` doit contenir l'UUID Corail du bateau (alias : `corail_boat_id`, `boat_id`, `id`).
Réponse : `{ success, matched, total, unmatched, results }`. Les bateaux inconnus ne sont pas créés.

## 3b. LECTURE — Récupérer les fiches check-in / check-out

Marevo Booking peut relire à tout moment l'état d'une fiche et le détail des inspections techniques :

```text
GET /marevo-webhook?token=<clé cc_…>&booking_id=<id réservation Marevo>
GET /marevo-webhook?token=<clé cc_…>&checkin_form_id=<uuid Corail>
GET /marevo-webhook?token=<clé cc_…>&boat_name=Saphir          (ou boat_id=<uuid Corail>)
GET /marevo-webhook?token=<clé cc_…>&boat_id=<uuid>&date=2026-08-20   (fiche couvrant cette date)
```

`booking_id` est l'identifiant de réservation envoyé par Marevo lors de la création de la fiche
(valeur stockée dans `marevo_booking_id`, ex. `6a895b1081166da443b24823`).
Par bateau, sans `date`, la fiche la plus récente est renvoyée.

Réponse (`success: true`) :

| Champ | Contenu |
| --- | --- |
| `status` | Statut de la fiche (`ready`, `used`, `completed`) |
| `checkin_completed` / `checkout_completed` | booléens |
| `checkin_inspection` | Inspection de check-in détaillée (ou `null`) |
| `checkout_inspection` | Inspection de check-out détaillée (ou `null`) |
| `inspections` | Tableau des deux inspections |

Chaque inspection contient : `type` (`checkin`/`checkout`), `date`, `overall_status`,
`technician_name`, `customer_name`, `general_notes`, `has_technician_signature`,
`has_customer_signature`, `item_summary` (compteurs `total`/`ok`/`needs_repair`/`not_checked`)
et `items` : la liste complète des points de contrôle
(`name`, `category`, `status`, `notes`, `photo_url`, `is_required`, `display_order`, triés par catégorie puis ordre).
Alias compatibles fournis : `checklist_items`, `checklistItems`, `item_details`, `checkin`, `checkout`, `data`, `details`.

404 si aucune fiche trouvée (`checkin_form_not_found`).

## 4. SORTANT — Corail → Marevo Booking

Corail pousse `checkin.completed` et `checkout.completed` vers l'URL Marevo configurée, avec
`checkin_form_id` + le `booking_id` Marevo, la clé `mk_…` en `x-api-key`. Journalisé dans `marevo_sync_log`.

## 6. Webhooks sortants (Corail → Marevo Booking)

Configurés dans Paramètres → Webhooks (table `outgoing_webhooks` : url, secret, events, active).
Événements : `checkin_started`, `checkin_completed`, `checkout_completed`, `checkin_deleted`.
Chaque envoi est un POST JSON avec le secret dans `?token=` et l'en-tête `x-webhook-secret`.
Corps : `event`, `checkin_form_id`, `booking_id`, `status`, `checkin_inspection`, `checkout_inspection`,
`dates { checkin, checkout }`, `sent_at`. Signatures et photos sont des URL signées (7 jours), jamais du base64.
En cas de code non 2xx : 3 nouvelles tentatives (2 s, 5 s, 10 s). Journal : table `outgoing_webhook_deliveries`.

## Dossier complet signé (état des lieux + certificat de signature électronique)

Dès qu'une fiche check-in ou check-out est signée par le technicien et le client, Corail produit le dossier complet
(tous les points de contrôle + certificat horodaté en dernière page). Il est fourni :

- dans chaque inspection (`checkin_inspection.dossier`, `checkout_inspection.dossier`, raccourci `dossier_url`) de l'API de lecture et des webhooks ;
- dans le tableau `documents` des webhooks `checkin_completed` / `checkout_completed`.

```json
"documents": [{
  "booking_id": "6a895b1081166da443b24823",
  "inspection_type": "checkout",
  "document_type": "inspection_dossier",
  "title": "Dossier complet check-out avec certificat de signature électronique",
  "file_name": "Dossier_checkout_2026-09-11_1363f8ea.html",
  "mime_type": "text/html",
  "file_url": "https://…/storage/v1/object/sign/checklist-dossiers/…",
  "url_expires_in_seconds": 604800
}]
```

Le lien expire au bout de 7 jours : Marevo Booking doit **télécharger le fichier à réception** et le classer dans les
documents de la réservation (`booking_id`). Le fichier s'ouvre dans un navigateur et s'imprime en PDF.
