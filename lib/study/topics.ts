// lib/study/topics.ts — how a topic's title is compared: never by its spacing or its capitals.

/** The most the database takes (migration 00308). */
export const TOPIC_TITLE_MAX = 120

/** The title as it is stored. Every write goes through this. */
export const cleanTitle = (title: string) => title.trim().replace(/\s+/g, " ")

/** The same for two titles that are one topic: the unique index on (business_id, lower(title)) has the same rule. */
export const titleKey = (title: string) => cleanTitle(title).toLowerCase()
