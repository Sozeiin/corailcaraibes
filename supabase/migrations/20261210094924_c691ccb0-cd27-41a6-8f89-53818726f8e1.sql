CREATE OR REPLACE FUNCTION maintenance_private.validate_stock_movement_type() RETURNS trigger LANGUAGE plpgsql SET search_path TO '' AS $function$
BEGIN
 IF NEW.movement_type NOT IN ('outbound_distribution','inbound_distribution','outbound_intervention','catalog_in','catalog_out') THEN RAISE EXCEPTION 'Type de mouvement de stock invalide'; END IF;
 RETURN NEW;
END;
$function$;