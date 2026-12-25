-- Rollback of 0013. Drops only the launch codes (all short-lived); no other data changes.
drop trigger embed_launches_erasure on app.memberships;
drop function app.drop_erased_launches();
drop function app.redeem_embed_launch(text);
drop function app.create_embed_launch(text, uuid, text, text, int);
drop table app.embed_launches;
delete from app.schema_migrations where version = '0013_embed_launch';
