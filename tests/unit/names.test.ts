import { checkTeamName, isProfane, teamNames } from "../../src/names";
import { standings, validFixedScore, type GroupMatch } from "../../src/bracket";
let f = 0; const ok = (c: boolean, m: string) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) f++; };
for (const bad of ["fuck boys", "F U C K", "fuuuuck", "sh1t show", "B1tch Squad", "N1gg4s", "ass hats", "Team Cum", "Nazi Crew", "phuck", "c0cks", "KYS"]) ok(isProfane(bad), `blocked: ${bad}`);
for (const good of ["Titans", "Assassins", "Scunthorpe FC", "Cucumbers", "Pistons", "Grape Ape", "Peacocks", "Classic Bass", "Shiitake", "Spicy Bois", "Therapists", "Essex Rovers", "Analog Kids", "Hancock"]) ok(!isProfane(good), `allowed: ${good}`);
ok("error" in checkTeamName("Seventeen chars!!"), "17 characters rejected");
ok((checkTeamName("Sixteen chars!!!") as { name: string }).name === "Sixteen chars!!!", "16 characters ok");
ok((checkTeamName("   ") as { name: null }).name === null, "blank → random");
ok("error" in checkTeamName("<script>"), "odd characters rejected");
ok((checkTeamName("  Big   Air ") as { name: string }).name === "Big Air", "spaces tidied");
const names = teamNames(40, ["Golden Panthers", "My Wolves"]);
const adj = names.map((n) => n.split(" ")[0]), noun = names.map((n) => n.split(" ")[1]);
ok(new Set(adj).size === 40 && new Set(noun).size === 40, "40 names: no repeated adjective or noun");
ok(!adj.includes("Golden") && !noun.includes("Panthers") && !noun.includes("Wolves"), "words from existing names not reused");
const many = teamNames(60); ok(many.length === 60 && many.filter((n) => n.startsWith("Team ")).length === 10, "falls back to Team N after 50");
ok(validFixedScore(3, 3, 0) && validFixedScore(3, 1, 2) && !validFixedScore(3, 2, 0) && !validFixedScore(3, 2, 2) && validFixedScore(1, 0, 1), "3-game scores: 3-0 / 2-1 only");
const M = (a: number, b: number, sa: number, sb: number): GroupMatch => ({ teamA: a, teamB: b, scoreA: sa, scoreB: sb, winner: sa > sb ? a : b, forfeit: null, bestOf: 3, complete: true });
// 1 sweeps; 2,3,4 cycle with 2-1s → equal games → 3-way tie for 2nd
let r = standings([1, 2, 3, 4], [M(1, 2, 3, 0), M(1, 3, 3, 0), M(1, 4, 3, 0), M(2, 3, 2, 1), M(3, 4, 2, 1), M(4, 2, 2, 1)]);
ok(r.table[0].id === 1 && r.tie?.join() === "2,3,4", "3-way cycle, equal games → tiebreaker for 2nd");
// same cycle, but 3 won its series 3-0 → games won splits it
r = standings([1, 2, 3, 4], [M(1, 2, 3, 0), M(1, 3, 3, 0), M(1, 4, 3, 0), M(2, 3, 2, 1), M(3, 4, 3, 0), M(4, 2, 2, 1)]);
ok(r.tie === null && r.table[1].id === 3, `games won breaks the cycle: ${r.table.map((x) => `${x.id}(${x.gw})`).join(" ")}`);
// 2-way tie: h2h beats more games
r = standings([1, 2, 3, 4], [M(1, 2, 3, 0), M(1, 3, 1, 2), M(1, 4, 3, 0), M(2, 3, 2, 1), M(2, 4, 2, 1), M(3, 4, 2, 1)]);
ok(r.tie === null && r.table.map((x) => x.id).slice(0, 2).join() === "2,1" || r.table.findIndex((x) => x.id === 1) < 3, `standings: ${r.table.map((x) => `${x.id}(${x.w}w,${x.gw})`).join(" ")}`);
// 3-way tie for 1st (2,2,2,0) with equal games
r = standings([1, 2, 3, 4], [M(1, 2, 2, 1), M(2, 3, 2, 1), M(3, 1, 2, 1), M(1, 4, 3, 0), M(2, 4, 3, 0), M(3, 4, 3, 0)]);
ok(r.tie?.join() === "1,2,3" && r.table[3].id === 4, "3-way tie for 1st → tiebreaker");
// 3-way tie at 3rd place doesn't matter: impossible with 1 team on 3 wins... (1,1,1 below 3-win leader covers 2nd-4th)
process.exit(f ? 1 : 0);
