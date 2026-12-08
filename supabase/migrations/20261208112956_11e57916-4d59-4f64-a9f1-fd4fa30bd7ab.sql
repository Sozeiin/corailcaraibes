CREATE OR REPLACE FUNCTION public.handle_intervention_completion() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF NEW.status='completed' AND (OLD.status IS NULL OR OLD.status<>'completed') THEN
   UPDATE public.stock_items SET quantity=stock_items.quantity-ip.quantity,last_updated=now() FROM public.intervention_parts ip WHERE stock_items.id=ip.stock_item_id AND ip.intervention_id=NEW.id AND ip.stock_item_id IS NOT NULL AND NOT ip.approval_managed;
   IF EXISTS(SELECT 1 FROM public.intervention_parts WHERE intervention_id=NEW.id AND stock_item_id IS NOT NULL AND NOT approval_managed) THEN
     INSERT INTO public.alerts(type,severity,title,message,base_id) VALUES('stock','info','Stock mis à jour automatiquement','Le stock a été décrémenté suite à la finalisation de l''intervention '||NEW.title,NEW.base_id);
   END IF;
 END IF;
 RETURN NEW;
END;
$$;