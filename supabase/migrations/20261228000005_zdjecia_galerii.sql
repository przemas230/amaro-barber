-- Publiczny magazyn zdjęć galerii. Dodaje i usuwa tylko personel.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('galeria', 'galeria', true, 2097152, array['image/jpeg']);
create policy "Personel dodaje zdjecia galerii" on storage.objects for insert to authenticated
  with check (bucket_id = 'galeria' and (select private.my_staff_id()) is not null);
create policy "Personel usuwa zdjecia galerii" on storage.objects for delete to authenticated
  using (bucket_id = 'galeria' and (select private.my_staff_id()) is not null);
create policy "Personel widzi zdjecia galerii" on storage.objects for select to authenticated
  using (bucket_id = 'galeria' and (select private.my_staff_id()) is not null);
