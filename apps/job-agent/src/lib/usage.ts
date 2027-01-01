import { getEnv } from "./env";

const defaultDailyLimit = 20;

export function dailyAiLimit() {
  const configured = getEnv().DAILY_AI_LIMIT?.trim();
  return configured && /^\d+$/.test(configured) ? Number(configured) : defaultDailyLimit;
}

/**
 * Counts one OpenAI-backed request against the user's daily cap (UTC), shared by generate, revise and CV parsing.
 * Call it just before the model call. Failed calls still count, because OpenAI may have billed them.
 * Returns the response to send when the cap is reached, otherwise null.
 */
export async function consumeAiRequest(userId: string) {
  const limit = dailyAiLimit();
  const day = new Date().toISOString().slice(0, 10);

  // A single statement, so parallel requests cannot slip past the cap.
  const row = await getEnv().DB.prepare(
    `INSERT INTO ai_usage (user_id, day, request_count) SELECT ?1, ?2, 1 WHERE ?3 > 0
     ON CONFLICT (user_id, day) DO UPDATE SET request_count = request_count + 1 WHERE request_count < ?3
     RETURNING request_count`
  )
    .bind(userId, day, limit)
    .first<{ request_count: number }>();

  if (row) return null;

  console.warn({ event: "ai_daily_limit_reached", userId, limit });
  return Response.json({ error: `You have reached the daily limit of ${limit} AI requests. It resets at midnight UTC.` }, { status: 429 });
}
