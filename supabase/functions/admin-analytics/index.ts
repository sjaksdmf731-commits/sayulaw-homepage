import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const allowedOrigins = new Set(["https://sayulaw.co.kr", "https://www.sayulaw.co.kr"]);
const cors = (request: Request) => {
  const origin = request.headers.get("origin") ?? "";
  return {
    "Access-Control-Allow-Origin": allowedOrigins.has(origin) ? origin : "https://sayulaw.co.kr",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
};
const respond = (request: Request, body: Record<string, unknown>, status = 200) =>
  Response.json(body, { status, headers: cors(request) });

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
const encode = (value: string) => base64url(new TextEncoder().encode(value));

async function getGoogleAccessToken(serviceAccount: Record<string, string>) {
  const now = Math.floor(Date.now() / 1000);
  const header = encode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = encode(JSON.stringify({
    iss: serviceAccount.client_email,
    scope: "https://www.googleapis.com/auth/analytics.readonly",
    aud: serviceAccount.token_uri || "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  }));
  const unsigned = header + "." + claim;
  const pem = serviceAccount.private_key.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g, "");
  const binary = atob(pem);
  const keyBytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", keyBytes, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const signature = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned)));
  const assertion = unsigned + "." + base64url(signature);
  const tokenResponse = await fetch(serviceAccount.token_uri || "https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
  });
  if (!tokenResponse.ok) throw new Error("Google OAuth token request failed");
  const tokenData = await tokenResponse.json();
  if (!tokenData.access_token) throw new Error("Google OAuth did not return an access token");
  return tokenData.access_token as string;
}

async function runReport(accessToken: string, propertyId: string, body: Record<string, unknown>) {
  const response = await fetch(`https://analyticsdata.googleapis.com/v1beta/properties/${propertyId}:runReport`, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const detail = await response.text();
    console.error("GA4 Data API error:", response.status, detail.slice(0, 1200));
    throw new Error("GA4 report request failed");
  }
  return await response.json();
}
const metric = (row: any, index: number) => Number(row?.metricValues?.[index]?.value ?? 0);
const dimension = (row: any, index: number) => String(row?.dimensionValues?.[index]?.value ?? "");

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: cors(request) });
  if (request.method !== "POST") return respond(request, { ok: false, message: "Method not allowed" }, 405);
  const origin = request.headers.get("origin") ?? "";
  if (!allowedOrigins.has(origin)) return respond(request, { ok: false, message: "허용되지 않은 요청입니다." }, 403);

  try {
    const authorization = request.headers.get("authorization") ?? "";
    const accessToken = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
    if (!accessToken) return respond(request, { ok: false, message: "로그인이 필요합니다." }, 401);

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !anonKey || !serviceRoleKey) {
      return respond(request, { ok: false, message: "관리자 통계 인증 설정이 완료되지 않았습니다." }, 503);
    }
    const userClient = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${accessToken}` } },
    });
    const { data: userResult, error: userError } = await userClient.auth.getUser(accessToken);
    if (userError || !userResult.user) return respond(request, { ok: false, message: "로그인 세션이 유효하지 않습니다." }, 401);

    const adminClient = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: profile, error: profileError } = await adminClient.from("profiles").select("is_admin").eq("id", userResult.user.id).single();
    if (profileError || profile?.is_admin !== true) return respond(request, { ok: false, message: "관리자 권한이 확인되지 않습니다." }, 403);

    const body = await request.json().catch(() => ({}));
    const requestedDays = Number(body?.days ?? 30);
    const days = [7, 30, 90].includes(requestedDays) ? requestedDays : 30;
    const propertyId = Deno.env.get("GA4_PROPERTY_ID");
    const serviceAccountRaw = Deno.env.get("GA4_SERVICE_ACCOUNT_JSON");
    if (!propertyId || !serviceAccountRaw) {
      return respond(request, { ok: false, code: "GA4_SETUP_REQUIRED", message: "GA4 통계 연동 설정이 필요합니다. Google 서비스 계정과 GA4 속성 ID를 등록해 주세요." }, 503);
    }
    const serviceAccount = JSON.parse(serviceAccountRaw);
    if (!serviceAccount.client_email || !serviceAccount.private_key) {
      return respond(request, { ok: false, message: "Google 서비스 계정 설정 형식이 올바르지 않습니다." }, 503);
    }

    const googleToken = await getGoogleAccessToken(serviceAccount);
    // GA4 date ranges are inclusive; subtract one so 7/30/90 means exactly that many calendar days including today.
    const dateRanges = [{ startDate: `${days - 1}daysAgo`, endDate: "today" }];
    const [summary, trend, channels, devices, events] = await Promise.all([
      runReport(googleToken, propertyId, { dateRanges, metrics: [{ name: "activeUsers" }, { name: "sessions" }, { name: "screenPageViews" }] }),
      runReport(googleToken, propertyId, { dateRanges, dimensions: [{ name: "date" }], metrics: [{ name: "activeUsers" }], orderBys: [{ dimension: { dimensionName: "date" } }], limit: 90 }),
      runReport(googleToken, propertyId, { dateRanges, dimensions: [{ name: "sessionDefaultChannelGroup" }], metrics: [{ name: "sessions" }], orderBys: [{ metric: { metricName: "sessions" }, desc: true }], limit: 8 }),
      runReport(googleToken, propertyId, { dateRanges, dimensions: [{ name: "deviceCategory" }], metrics: [{ name: "activeUsers" }], orderBys: [{ metric: { metricName: "activeUsers" }, desc: true }], limit: 5 }),
      runReport(googleToken, propertyId, {
        dateRanges,
        dimensions: [{ name: "eventName" }],
        metrics: [{ name: "eventCount" }],
        dimensionFilter: { filter: { fieldName: "eventName", inListFilter: { values: ["consult_cta_click", "generate_lead"], caseSensitive: true } } },
      }),
    ]);
    const eventCounts: Record<string, number> = { consult_cta_click: 0, generate_lead: 0 };
    for (const row of events.rows ?? []) {
      const name = dimension(row, 0);
      if (name in eventCounts) eventCounts[name] = metric(row, 0);
    }
    const firstSummaryRow = summary.rows?.[0];
    return respond(request, {
      ok: true,
      data: {
        summary: { activeUsers: metric(firstSummaryRow, 0), sessions: metric(firstSummaryRow, 1), screenPageViews: metric(firstSummaryRow, 2) },
        events: eventCounts,
        trend: (trend.rows ?? []).map((row: any) => ({ date: dimension(row, 0), activeUsers: metric(row, 0) })),
        channels: (channels.rows ?? []).map((row: any) => ({ channel: dimension(row, 0), sessions: metric(row, 0) })),
        devices: (devices.rows ?? []).map((row: any) => ({ device: dimension(row, 0), activeUsers: metric(row, 0) })),
        days,
      },
    });
  } catch (error) {
    console.error("admin-analytics failed:", error);
    return respond(request, { ok: false, message: "통계 조회 중 오류가 발생했습니다. 관리자 설정과 GA4 권한을 확인해 주세요." }, 502);
  }
});
