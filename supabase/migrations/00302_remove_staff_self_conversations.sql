-- Remove client-chat threads whose "client" is not a client.
--
-- Until 2026-11-29 the messaging dock (components/messaging/MessagingMount.tsx)
-- mounted every signed-in non-admin as a CLIENT, and lib/messaging/access.ts
-- sorted any non-admin as the client side. So a staff member who opened the
-- dock got a conversation naming THEMSELVES as the client, which then showed in
-- the owner's inbox. Client chat is owner-only now (registry OWNER_ONLY_PREFIXES,
-- sideForSession and resolveParticipant refuse staff), so these rows can never
-- be opened again; they are junk in the owner's inbox.
--
-- Keyed on the users' role, not on ids read off a clone: prod held 2 such rows
-- (0 messages) on 2026-11-29 and the dev clone held 7 (0 messages).
--
-- EMPTY threads only. A thread with messages is kept even when its client is no
-- longer a client (an athlete later made staff, say): it holds a real exchange,
-- and deleting it would cascade the messages away (ON DELETE CASCADE, 00199).
-- Such a thread is unreachable to staff now but stays visible to the owner.

delete from conversations c
using users u
where u.id = c.client_user_id
  and u.role <> 'client'
  and not exists (select 1 from messages m where m.conversation_id = c.id);
