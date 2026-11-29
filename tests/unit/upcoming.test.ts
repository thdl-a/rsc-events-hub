import { buildAnnouncement } from "../../src/upcoming";
let fail = 0;
const ok = (c: boolean, m: string) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) fail++; };

const ev = { title: "Friday Cup", summary: "3v3 single elimination.", details: "Bring your best team.", startsAt: "2026-12-05T01:00:00.000Z", signupsOpenAt: "2026-12-03T23:00:00.000Z", signupCloseAt: "2026-12-05T00:30:00.000Z" };
const ROLE = "123456789012345678";
const P1 = { roles: [ROLE], everyone: false }, NONE = { roles: [] as string[], everyone: false };
const a = buildAnnouncement(ev, P1, "https://events.example.workers.dev");
const unix = Math.floor(Date.parse(ev.startsAt) / 1000);

ok(a.payload.content === `<@&${ROLE}> New event: **Friday Cup**`, "content pings the role and names the event");
ok(JSON.stringify(a.payload.allowed_mentions) === JSON.stringify({ parse: [], roles: [ROLE] }), "only the listed role may be pinged (never @everyone or users)");
ok(a.payload.embeds[0].fields[0].value === `<t:${unix}:F> (<t:${unix}:R>)`, "start time uses Discord timestamp codes (local time + countdown)");
ok(a.payload.embeds[0].fields.map((f) => f.name).join() === "Starts,Signups open,Signups close,Sign up", "embed fields in order");
ok(a.payload.embeds[0].description === "3v3 single elimination.\n\nBring your best team.", "summary then details");
ok(a.payload.embeds[0].url === "https://events.example.workers.dev", "embed links back to the site");
ok(a.text.startsWith(`<@&${ROLE}>\n**Friday Cup**`) && a.text.includes(`Starts: <t:${unix}:F>`) && a.text.endsWith("Sign up here: https://events.example.workers.dev"), "copy text: ping, title, times, link");
ok(a.text.length < 2000, "copy text fits Discord's 2000-character limit");

const two = buildAnnouncement(ev, { roles: [ROLE, "223456789012345678"], everyone: false }, "https://x.dev");
ok(two.payload.content === `<@&${ROLE}> <@&223456789012345678> New event: **Friday Cup**` && JSON.stringify(two.payload.allowed_mentions) === JSON.stringify({ parse: [], roles: [ROLE, "223456789012345678"] }), "several roles: all pinged in one line and all allowed");
const all = buildAnnouncement(ev, { roles: [ROLE], everyone: true }, "https://x.dev");
ok(all.payload.content.startsWith("@everyone <@&") && JSON.stringify(all.payload.allowed_mentions) === JSON.stringify({ parse: ["everyone"], roles: [ROLE] }), "@everyone: shown first and explicitly allowed, only when asked for");
ok(!a.payload.content.includes("@everyone") && !a.payload.allowed_mentions.parse.length, "no @everyone unless asked");
const five = buildAnnouncement({ ...ev, title: "T".repeat(100), summary: "s".repeat(200), details: "d".repeat(1500) }, { roles: ["1".repeat(19), "2".repeat(19), "3".repeat(19), "4".repeat(19), "5".repeat(19)], everyone: true }, "https://x.dev");
ok(JSON.stringify(five.payload).length < 6000 && five.payload.content.length <= 2000, `five roles + @everyone + max title: ping line ${five.payload.content.length} characters, within Discord's limit`);

const long = buildAnnouncement({ ...ev, summary: "s".repeat(200), details: "d".repeat(1500) }, P1, "https://events.example.workers.dev");
ok(long.text.length < 2000, `worst-case copy text still fits (${long.text.length} characters)`);

const worst = buildAnnouncement({ ...ev, title: "T".repeat(100), summary: "s".repeat(200), details: "d".repeat(1500) }, P1, "https://rsc-events-hub.some-long-account-name.workers.dev");
ok(worst.text.length <= 2000 && worst.text.includes("…") && worst.text.includes("Sign up here: https://rsc-events-hub"), `max title, summary, details and a long address: ${worst.text.length} characters, details trimmed, link kept`);
const roomy = buildAnnouncement({ ...ev, details: "d".repeat(300) }, P1, "https://x.dev");
ok(roomy.text.includes("d".repeat(300)) && !roomy.text.includes("…"), "short details are never trimmed");

const bare = buildAnnouncement({ title: "Quick one", summary: "", details: "", startsAt: ev.startsAt, signupsOpenAt: null, signupCloseAt: null }, NONE, "https://x.dev");
ok(bare.payload.content === "New event: **Quick one**" && bare.payload.allowed_mentions.roles.length === 0, "no role set: no ping");
ok(bare.payload.embeds[0].fields.map((f) => f.name).join() === "Starts,Sign up" && bare.payload.embeds[0].description === "", "optional parts left out when blank");
ok(!bare.text.includes("<@&") && !/\n\n\n/.test(bare.text), "copy text: no stray ping or blank lines");
const fiveRoles = { roles: ["1".repeat(20), "2".repeat(20), "3".repeat(20), "4".repeat(20), "5".repeat(20)], everyone: false };
const maxEv = { ...ev, title: "T".repeat(100), summary: "s".repeat(200), details: "d".repeat(1500) };
const cb = buildAnnouncement(maxEv, NONE, "https://rsc-events-hub.some-long-account-name.workers.dev").copyBody;
const withPings = fiveRoles.roles.map((r) => `<@&${r}>`).join(" ") + "\n" + cb;
ok(!cb.includes("<@&") && withPings.length <= 2000 && withPings.includes("Sign up here: "), `copy body plus 5 role pings still fits (${withPings.length} characters)`);
ok(buildAnnouncement(ev, P1, "https://x.dev").copyBody === buildAnnouncement(ev, NONE, "https://x.dev").text, "copy body is the text with no ping line");

console.log(fail ? `\n${fail} FAILED` : "\nALL PASSED");
process.exit(fail ? 1 : 0);
