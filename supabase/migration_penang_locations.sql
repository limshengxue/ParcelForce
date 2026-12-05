-- Move four demo records from the strait onto the Penang mainland.
-- Coordinates only: preserve assignments, promises, custody, plans and history.
begin;
update public.hubs set lng = 100.435 where id = 'H-PNG';
update public.vehicles set lng = 100.43 where id = 'V-PNG-2';
update public.deliveries set lng = 100.425 where id = 'DLV-48224';
update public.deliveries set lng = 100.427 where id = 'DLV-48221';
commit;
