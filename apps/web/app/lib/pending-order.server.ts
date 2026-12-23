import { redirect } from "react-router";
import {
  createDb,
  eq,
  pendingOrders,
} from "@iwfw/db";
import { newId } from "./ids";
import {
  emptyQuestionnaire,
  parseQuestionnaire,
  type OrderQuestionnaire,
} from "./order-questionnaire";

export const ORDER_COOKIE = "iwfw_order";
export const ORDER_TTL_MS = 1000 * 60 * 60 * 24 * 14; // 14 days

/** Unpaid get-started funnel statuses staff can remind or delete. */
export const UNPAID_FUNNEL_STATUSES = [
  "draft",
  "ready_for_checkout",
  "checkout_open",
  "expired",
  "abandoned",
  "failed",
] as const;

export type UnpaidFunnelStatus = (typeof UNPAID_FUNNEL_STATUSES)[number];

export function isUnpaidFunnelStatus(
  status: string,
): status is UnpaidFunnelStatus {
  return (UNPAID_FUNNEL_STATUSES as readonly string[]).includes(status);
}

export function cookieMaxAgeSecFromExpiry(
  expiresAt: Date,
  nowMs = Date.now(),
): number {
  return Math.max(60, Math.floor((expiresAt.getTime() - nowMs) / 1000));
}

type Db = ReturnType<typeof createDb>;

export function orderCookieHeader(resumeToken: string, maxAgeSec: number): string {
  return `${ORDER_COOKIE}=${encodeURIComponent(resumeToken)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}`;
}

export function clearOrderCookieHeader(): string {
  return `${ORDER_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

export function readResumeToken(request: Request): string | null {
  const cookie = request.headers.get("cookie") || "";
  const match = cookie.match(new RegExp(`(?:^|;\\s*)${ORDER_COOKIE}=([^;]+)`));
  return match ? decodeURIComponent(match[1]) : null;
}

export async function getPendingOrderByResumeToken(db: Db, token: string) {
  return db
    .select()
    .from(pendingOrders)
    .where(eq(pendingOrders.resumeToken, token))
    .get();
}

export async function getPendingOrderById(db: Db, id: string) {
  return db.select().from(pendingOrders).where(eq(pendingOrders.id, id)).get();
}

type PendingOrder = NonNullable<
  Awaited<ReturnType<typeof getPendingOrderById>>
>;

/** A prospect we can show in Admin → Orders (name + email from the first step). */
export function orderHasInitialDetails(order: {
  email?: string | null;
  fullName?: string | null;
}): boolean {
  return Boolean(order.fullName?.trim() && order.email?.includes("@"));
}

/** Paid rows always list; unpaid drafts only after personal details are saved. */
export function isStaffVisibleOrder(order: {
  status: string;
  email?: string | null;
  fullName?: string | null;
}): boolean {
  if (order.status === "paid") return true;
  return orderHasInitialDetails(order);
}

/** Statuses a reminder or resume link must revive so checkout can continue. */
export function unpaidOrderNeedsRevive(status: string): boolean {
  return status === "expired" || status === "abandoned" || status === "failed";
}

export function revivedUnpaidOrderStatus(order: {
  status: string;
  termsAcceptedAt: Date | null;
  domainName: string | null;
  email: string | null;
}): "draft" | "ready_for_checkout" | "checkout_open" {
  if (order.status === "ready_for_checkout" || order.status === "checkout_open") {
    return order.status;
  }
  if (order.termsAcceptedAt && order.domainName && order.email) {
    return "ready_for_checkout";
  }
  return "draft";
}

export async function getExistingDraftOrder(
  db: Db,
  request: Request,
): Promise<PendingOrder | null> {
  const existingToken = readResumeToken(request);
  if (!existingToken) return null;
  const existing = await getPendingOrderByResumeToken(db, existingToken);
  if (
    existing &&
    existing.status !== "expired" &&
    existing.status !== "paid" &&
    (!existing.expiresAt || existing.expiresAt.getTime() > Date.now())
  ) {
    return existing;
  }
  return null;
}

/** Later funnel steps: continue a saved order, or send them to enter personal details. */
export async function requireDraftOrder(
  db: Db,
  request: Request,
): Promise<{ order: PendingOrder }> {
  const order = await getExistingDraftOrder(db, request);
  if (!order) throw redirect("/get-started/personal");
  return { order };
}

export async function createDraftOrder(
  db: Db,
): Promise<{ order: PendingOrder; setCookie: string }> {
  const id = newId("ord");
  const resumeToken = newId("resume");
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ORDER_TTL_MS);
  await db.insert(pendingOrders).values({
    id,
    resumeToken,
    status: "draft",
    questionnaireJson: JSON.stringify(emptyQuestionnaire()),
    expiresAt,
  });
  const order = await getPendingOrderById(db, id);
  if (!order) throw new Error("Failed to create pending order");
  return {
    order,
    setCookie: orderCookieHeader(resumeToken, Math.floor(ORDER_TTL_MS / 1000)),
  };
}

export function orderQuestionnaire(
  order: { questionnaireJson: string },
): OrderQuestionnaire {
  return parseQuestionnaire(order.questionnaireJson);
}

export async function saveQuestionnaireProgress(options: {
  db: Db;
  orderId: string;
  data: OrderQuestionnaire;
  step: number;
}) {
  const now = new Date();
  await options.db
    .update(pendingOrders)
    .set({
      questionnaireJson: JSON.stringify(options.data),
      questionnaireStep: options.step,
      email: options.data.contact.email.trim().toLowerCase() || null,
      fullName: options.data.contact.fullName.trim() || null,
      phone: options.data.contact.phone.trim() || null,
      tradingName: options.data.business.tradingName.trim() || null,
      updatedAt: now,
    })
    .where(eq(pendingOrders.id, options.orderId));
}
