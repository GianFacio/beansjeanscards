-- Run once in the Supabase SQL Editor for an existing community installation.
-- New installations already receive photo_updated_at from supabase-community-setup.sql.
alter table public.community_cards
    add column if not exists photo_updated_at timestamptz;

create or replace function public.touch_community_card_photo_update()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    if old.photos is distinct from new.photos then
        update public.community_cards
        set photo_updated_at = now()
        where source_store_card_id = new.id;
    end if;
    return new;
end;
$$;

revoke all on function public.touch_community_card_photo_update() from public, anon, authenticated;

drop trigger if exists touch_community_card_photo_update on public.cards;
create trigger touch_community_card_photo_update
after update of photos on public.cards
for each row
execute function public.touch_community_card_photo_update();

create or replace function public.set_community_card_photo_updated_at()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    if old.photo_path is distinct from new.photo_path
       or old.back_photo_path is distinct from new.back_photo_path then
        new.photo_updated_at = now();
    end if;
    return new;
end;
$$;

drop trigger if exists set_community_card_photo_updated_at on public.community_cards;
create trigger set_community_card_photo_updated_at
before update of photo_path, back_photo_path on public.community_cards
for each row
execute function public.set_community_card_photo_updated_at();
