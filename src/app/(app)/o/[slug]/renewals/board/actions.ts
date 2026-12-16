"use server";

import { revalidatePath } from "next/cache";
import { forbidden } from "next/navigation";
import { z } from "zod";

import { requireUser } from "@/lib/auth/session";
import {
  boardReminderErrorMessage,
  boardReminderQueuedMessage,
  boardSegmentSchema,
  canSendBoardReminders,
} from "@/lib/domain/renewals-board";
import { getOrganizationBySlug } from "@/lib/orgs";
import { createClient } from "@/lib/supabase/server";

export type BoardReminderState = { ok?: boolean; message?: string; queued?: number };

/*
 * Server actions are public POST endpoints and arguments bound with .bind() come back from the
 * browser, so the slug and the segment are untrusted and checked here. Nothing else is read from
 * the request: the org id comes from the slug lookup, the members and their addresses from the
 * database (send_renewal_board_reminders(), which checks the role again and uses today in Manila).
 */
const slugArgSchema = z.string();
const queuedSchema = z.number().int().nonnegative();

/**
 * Queues one renewal reminder email (outbox, status queued) for every member in one renewals board
 * list: "due", "grace" or "lapsed". Owners and admins only; anyone else gets HTTP 403.
 */
export async function sendBoardReminders(slug: unknown, segment: unknown): Promise<BoardReminderState> {
  await requireUser();
  const parsedSlug = slugArgSchema.safeParse(slug);
  const org = parsedSlug.success ? await getOrganizationBySlug(parsedSlug.data) : null;
  if (!org || !canSendBoardReminders(org.access)) forbidden();

  const parsedSegment = boardSegmentSchema.safeParse(segment);
  if (!parsedSegment.success) return { ok: false, message: "That request was not valid. Reload the page and try again." };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("send_renewal_board_reminders", {
    p_org: org.id,
    p_segment: parsedSegment.data,
  });
  if (error) {
    if (error.code !== "42501") console.error("send_renewal_board_reminders failed", error.code);
    return { ok: false, message: boardReminderErrorMessage(error) };
  }

  revalidatePath(`/o/${org.slug}/renewals/board`);
  revalidatePath(`/o/${org.slug}/outbox`);
  const queued = queuedSchema.safeParse(data);
  if (!queued.success) {
    console.error("send_renewal_board_reminders: unexpected result shape");
    return { ok: true, message: "The reminders were queued. See them in the Outbox." };
  }
  return { ok: true, queued: queued.data, message: boardReminderQueuedMessage(parsedSegment.data, queued.data) };
}
