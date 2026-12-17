revoke all privileges on public.ht_member_profiles from public, anon, authenticated;
revoke all privileges (user_id,display_name,pseudonym,bio,instagram,facebook,tiktok,snapchat,linkedin,avatar,is_public,updated_at) on public.ht_member_profiles from public, anon, authenticated;
revoke execute on function ht_private.public_profile_visible(uuid) from public, anon, authenticated;