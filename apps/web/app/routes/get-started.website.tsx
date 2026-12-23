import { redirect } from "react-router";
import { createDb } from "@iwfw/db";
import { getEnv } from "../lib/env.server";
import { requireDraftOrder } from "../lib/pending-order.server";
import { questionnaireResumePath } from "../lib/order-questionnaire";
import type { Route } from "./+types/get-started.website";

/** Legacy URL — send customers to the right step in the new funnel. */
export async function loader({ request, context }: Route.LoaderArgs) {
  const db = createDb(getEnv(context).DB);
  const { order } = await requireDraftOrder(db, request);
  throw redirect(questionnaireResumePath(order.questionnaireStep));
}

export default function GetStartedWebsiteRedirect(_props: Route.ComponentProps) {
  return null;
}
