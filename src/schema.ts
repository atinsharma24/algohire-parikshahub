import {pgTable,text,integer,uuid,jsonb,timestamp} from 'drizzle-orm/pg-core';
export const paymentTable=pgTable('payments',{candidateId:text('candidate_id').primaryKey(),providerKey:text('provider_key').notNull(),state:text('state').notNull(),amount:integer('amount').notNull()});
export const cardVersions=pgTable('card_versions',{id:uuid('id').primaryKey(),candidateId:text('candidate_id').notNull(),version:integer('version').notNull(),seat:jsonb('seat').notNull(),photoVersion:integer('photo_version').notNull(),objectKey:text('object_key'),createdAt:timestamp('created_at',{withTimezone:true}).notNull()});
export const cardHeads=pgTable('card_heads',{candidateId:text('candidate_id').primaryKey(),version:integer('version').notNull(),activeId:uuid('active_id')});
