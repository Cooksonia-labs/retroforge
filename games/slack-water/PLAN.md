# Slack Water

## Goal

A night-shift operative exposing the harbour commissioner who is selling his port to arms smugglers follows the guns across the sea -- and learns the truth will cost him everyone he loves. A cinematic third-person stealth campaign of about 7 hours of play — 21 missions in 4 acts, about 20 minutes each, plus about 69 minutes of cutscenes (8 h 9 min in all), built one mission per session. The story is in STORY.md; the mission format is in README.md.

## Milestones

### M1 — Night Shift

Calder container terminal, gate 4 · 01:40 · rain. Tomas's first night for the Lantern Office: across a terminal lit like a stage to the dispatcher's hut, where a gate log records every container that left without a scan.

- Objective: Copy the gate log from the dispatcher's terminal and leave by the rail gate.
- Introduce: light and shadow: lamps, dark routes, the light meter.
- About 4 guards, 0 cameras, `rules.max_alarms` 3, ~20 minutes to play.
- Briefing and radio lines in the voices of Iris Okafor and Tomas Hale; land the twist: The unscanned releases were signed off under the Harbour Commissioner's own code.
- Cutscenes: copy mission 1's "cutscenes" from story.json into the mission file unchanged (15 lines of dialogue).
- Replace the sample missions: missions/campaign.json lists only this story's missions, starting with this one.

**Acceptance:** missions/m01-night-shift.json exists and is listed in missions/campaign.json, and `godot --headless --path . --script res://tests/selftest.gd` passes -- which proves every objective and guard route can be reached and the mission runs.

### M2 — Weighbridge

The truck weighbridge on the north road · 02:20 · rain. A weighbridge that always reads the same weight, whatever is on it. Two patrols cross the yard and a gatehouse guard sits with his back to the culvert.

- Objective: Take the tampered calibration chip from the weighbridge office and leave by the culvert.
- Introduce: patrols that cross and a guard post with its back to an entrance.
- About 4 guards, 0 cameras, `rules.max_alarms` 3, ~20 minutes to play.
- Briefing and radio lines in the voices of Iris Okafor and Tomas Hale; land the twist: The chip was fitted by a contractor the harbour board pays through a company that does not exist.
- Cutscenes: copy mission 2's "cutscenes" from story.json into the mission file unchanged (11 lines of dialogue).
- Append it to missions/campaign.json after m01-night-shift.json.

**Acceptance:** missions/m02-weighbridge.json exists and is listed in missions/campaign.json, and `godot --headless --path . --script res://tests/selftest.gd` passes -- which proves every objective and guard route can be reached and the mission runs.

### M3 — Glass Floor

Harbour Authority tower, 31st floor · 23:50 · storm. Sallow's floor of the Harbour Authority tower: open-plan glass, a view of the whole port and cameras that sweep it. His diary lives on a server in the records room.

- Objective: Copy Sallow's diary from the records-room server and leave by the service lift.
- Introduce: security cameras.
- About 5 guards, 0 cameras, `rules.max_alarms` 3, ~20 minutes to play.
- Briefing and radio lines in the voices of Iris Okafor and Tomas Hale; land the twist: One meeting repeats every week in the diary: 'D.R. -- slack water'.
- Cutscenes: copy mission 3's "cutscenes" from story.json into the mission file unchanged (15 lines of dialogue).
- Append it to missions/campaign.json after m02-weighbridge.json.

**Acceptance:** missions/m03-glass-floor.json exists and is listed in missions/campaign.json, and `godot --headless --path . --script res://tests/selftest.gd` passes -- which proves every objective and guard route can be reached and the mission runs.

### M4 — Dry Dock Nine

Dry dock 9, the old shipyard · 03:10 · rain. The containers are loaded at night from dry dock nine, where every door is locked and the crane log is kept on paper so nothing can be deleted.

- Objective: Pick your way into the dock office and take the crane loading log, then leave by the slipway.
- Introduce: locked doors and lockpicking.
- About 5 guards, 1 camera, `rules.max_alarms` 3, ~20 minutes to play.
- Briefing and radio lines in the voices of Iris Okafor and Tomas Hale; land the twist: The log names the crane operator who loaded every unscanned container: Luca Hale.
- Cutscenes: copy mission 4's "cutscenes" from story.json into the mission file unchanged (17 lines of dialogue).
- Append it to missions/campaign.json after m03-glass-floor.json.

**Acceptance:** missions/m04-dry-dock-nine.json exists and is listed in missions/campaign.json, and `godot --headless --path . --script res://tests/selftest.gd` passes -- which proves every objective and guard route can be reached and the mission runs.

### M5 — Harrow Market

Harrow fish market, Calder · 06:30 · rain. The morning after the crane log. Tomas walks Harrow market in daylight among the traders, looking for the Marrow Line's paymaster -- and finds his brother buying coffee.

- Objective: Learn when Dima Rusk counts the money, and talk to Luca.
- Introduce: a named target to take down quietly (a knockout objective).
- About 5 guards, 1 camera, `rules.max_alarms` 3, ~20 minutes to play.
- Briefing and radio lines in the voices of Iris Okafor and Tomas Hale; land the twist: The honest police inspector Iris won't trust yet finds Tomas first.
- Cutscenes: copy mission 5's "cutscenes" from story.json into the mission file unchanged (16 lines of dialogue).
- Append it to missions/campaign.json after m04-dry-dock-nine.json.

**Acceptance:** missions/m05-harrow-market.json exists and is listed in missions/campaign.json, and `godot --headless --path . --script res://tests/selftest.gd` passes -- which proves every objective and guard route can be reached and the mission runs.

### M6 — The Paymaster

Harrow fish market cold store · 04:00 · rain. Dima Rusk counts the Marrow Line's money in the back of a fish market before the traders arrive. He is a careful man with careful guards, and his ledger never leaves his coat.

- Objective: Knock out Dima Rusk without raising the market, take his ledger, and leave by the quay.
- Introduce: bodies: carrying them out of the light.
- About 6 guards, 1 camera, `rules.max_alarms` 3, ~20 minutes to play.
- Briefing and radio lines in the voices of Iris Okafor and Tomas Hale; land the twist: Rusk's ledger lists payments to Luca -- and one entry marked 'insurance: the engineer'.
- Cutscenes: copy mission 6's "cutscenes" from story.json into the mission file unchanged (18 lines of dialogue).
- Append it to missions/campaign.json after m05-harrow-market.json.

**Acceptance:** missions/m06-the-paymaster.json exists and is listed in missions/campaign.json, and `godot --headless --path . --script res://tests/selftest.gd` passes -- which proves every objective and guard route can be reached and the mission runs.

### M7 — Cold Chain

Polar Freight refrigerated warehouse · 02:30 · clear. Rusk's people know their paymaster was robbed and the warehouse is full of searchers. Anyone Tomas puts down has to be carried out of the light before the next patrol finds them.

- Objective: Copy the refrigeration company's shipping records from the office terminal and leave by the loading bay. Leave no one where they will be found.
- Introduce: shooting out lamps to make a route.
- About 6 guards, 1 camera, `rules.max_alarms` 3, ~20 minutes to play.
- Briefing and radio lines in the voices of Iris Okafor and Tomas Hale; land the twist: Sallow's security has a list of 'risks'. Nadia's name is at the top of it.
- Cutscenes: copy mission 7's "cutscenes" from story.json into the mission file unchanged (15 lines of dialogue).
- Append it to missions/campaign.json after m06-the-paymaster.json.

**Acceptance:** missions/m07-cold-chain.json exists and is listed in missions/campaign.json, and `godot --headless --path . --script res://tests/selftest.gd` passes -- which proves every objective and guard route can be reached and the mission runs.

### M8 — Lamplighters

Calder rail sidings · 01:15 · rain. The unscanned containers sit on siding three waiting for a night train. The yard is flooded with light for exactly this reason. Tomas has a pellet gun and a lot of lamps to put out.

- Objective: Reach siding three and take the seal from the Marrow Line container, then leave by the culvert.
- Introduce: total darkness: night vision and its battery.
- About 6 guards, 1 camera, `rules.max_alarms` 2, ~20 minutes to play.
- Briefing and radio lines in the voices of Iris Okafor and Tomas Hale; land the twist: The container holds rifles, crated as machine parts, bound for the Marrow Line.
- Cutscenes: copy mission 8's "cutscenes" from story.json into the mission file unchanged (17 lines of dialogue).
- Append it to missions/campaign.json after m07-cold-chain.json.

**Acceptance:** missions/m08-lamplighters.json exists and is listed in missions/campaign.json, and `godot --headless --path . --script res://tests/selftest.gd` passes -- which proves every objective and guard route can be reached and the mission runs.

### M9 — Blackout

Calder east substation · 00:40 · storm. Half of east Calder has gone dark in the storm, and Iris sends Tomas to the substation to prove it was switched off by hand. Inside there is no light at all -- only night vision and a draining battery.

- Objective: Copy the switching log from the substation control room and leave by the cable trench.
- Introduce: noise makers to pull guards off a door.
- About 6 guards, 2 cameras, `rules.max_alarms` 2, ~20 minutes to play.
- Briefing and radio lines in the voices of Iris Okafor and Tomas Hale; land the twist: The blackout was cover. While Tomas was in the dark, Sallow's men found the safe flat. Nadia is dead.
- Cutscenes: copy mission 9's "cutscenes" from story.json into the mission file unchanged (17 lines of dialogue).
- Append it to missions/campaign.json after m08-lamplighters.json.

**Acceptance:** missions/m09-blackout.json exists and is listed in missions/campaign.json, and `godot --headless --path . --script res://tests/selftest.gd` passes -- which proves every objective and guard route can be reached and the mission runs.

### M10 — Evidence

Calder central police, evidence store · 03:30 · rain. The police evidence store, the night after. Nadia's phone is in a locker behind a door two officers never leave. Tomas has three noise makers and nothing left to lose.

- Objective: Take Nadia's phone from the evidence store and leave by the car park.
- Introduce: guards with flashlights outdoors.
- About 7 guards, 2 cameras, `rules.max_alarms` 2, ~20 minutes to play.
- Briefing and radio lines in the voices of Iris Okafor and Tomas Hale; land the twist: The phone holds her last voicemail, her copy of the manifests -- and a photo of Iris meeting Anton Brask.
- Cutscenes: copy mission 10's "cutscenes" from story.json into the mission file unchanged (20 lines of dialogue).
- Append it to missions/campaign.json after m09-blackout.json.

**Acceptance:** missions/m10-evidence.json exists and is listed in missions/campaign.json, and `godot --headless --path . --script res://tests/selftest.gd` passes -- which proves every objective and guard route can be reached and the mission runs.

### M11 — Searchlights

Kell Point shipbreakers' yard · 02:00 · rain. The photo shows Iris getting out of Anton Brask's car at Kell Point, where the Marrow Line cuts up old ships. Tomas goes without telling her. Brask's men walk the yard with flashlights.

- Objective: Copy Brask's phone records from the yard office and leave by the beach.
- Introduce: tailing a target without losing him or being seen (a tail objective).
- About 7 guards, 2 cameras, `rules.max_alarms` 2, ~20 minutes to play.
- Briefing and radio lines in the voices of Iris Okafor and Tomas Hale; land the twist: The safehouse address was sent to Brask from the Lantern Office's own line, the night Nadia died.
- Cutscenes: copy mission 11's "cutscenes" from story.json into the mission file unchanged (5 lines of dialogue).
- Append it to missions/campaign.json after m10-evidence.json.

**Acceptance:** missions/m11-searchlights.json exists and is listed in missions/campaign.json, and `godot --headless --path . --script res://tests/selftest.gd` passes -- which proves every objective and guard route can be reached and the mission runs.

### M12 — The Tail

Calder old town, the night market to the ferry steps · 22:30 · clear. Iris has a meeting tonight she hasn't told Tomas about. He follows her through the night market to see who she meets -- without losing her, and without her ever knowing he is there.

- Objective: Tail Iris Okafor through the market to her meeting without losing her or being seen, then leave by the ferry steps.
- Introduce: an escape on a clock with the alarm already up (rules.escape_seconds).
- About 7 guards, 2 cameras, `rules.max_alarms` 2, ~20 minutes to play.
- Briefing and radio lines in the voices of Iris Okafor and Tomas Hale; land the twist: Iris meets no one. She comes to the ferry steps to be found, because she knew he would follow her.
- Cutscenes: copy mission 12's "cutscenes" from story.json into the mission file unchanged (18 lines of dialogue).
- Append it to missions/campaign.json after m11-searchlights.json.

**Acceptance:** missions/m12-the-tail.json exists and is listed in missions/campaign.json, and `godot --headless --path . --script res://tests/selftest.gd` passes -- which proves every objective and guard route can be reached and the mission runs.

### M13 — Crane Forty

Container crane 40, Calder terminal · 03:00 · storm. Brask's men are already on the terminal and the alarm is already up. Tomas has to get to the top of crane forty, get his brother down, and get out by the water stairs before Brask closes the terminal.

- Objective: Reach Luca at the foot of crane forty, then escape by the water stairs before the clock runs out.
- Introduce: a place to walk and talk: no enemies, people to question, clues to read (kind "hub").
- About 8 guards, 2 cameras, `rules.max_alarms` 2, ~20 minutes to play.
- Briefing and radio lines in the voices of Iris Okafor and Tomas Hale; land the twist: Luca chooses his brother: he will testify that he loaded the rifles, and on whose orders.
- Cutscenes: copy mission 13's "cutscenes" from story.json into the mission file unchanged (23 lines of dialogue).
- Append it to missions/campaign.json after m12-the-tail.json.

**Acceptance:** missions/m13-crane-forty.json exists and is listed in missions/campaign.json, and `godot --headless --path . --script res://tests/selftest.gd` passes -- which proves every objective and guard route can be reached and the mission runs.

### M14 — The Marrow Line

The freighter Corvina, at anchor in the roads · 02:40 · rain. The rifles and Daniel Okafor are aboard the Corvina at anchor, waiting for the storm. Tomas boards from the water to copy her manifest -- and doesn't get off.

- Objective: Copy the Corvina's manifest on the bridge, find where Daniel is held, and get into the forward hold before she sails.
- Introduce: a chase on foot: catch a runner before he reaches his car (kind "chase").
- About 8 guards, 3 cameras, `rules.max_alarms` 2, ~20 minutes to play.
- Briefing and radio lines in the voices of Iris Okafor and Tomas Hale; land the twist: She sails with Tomas still aboard.
- Cutscenes: copy mission 14's "cutscenes" from story.json into the mission file unchanged (17 lines of dialogue).
- Append it to missions/campaign.json after m13-crane-forty.json.

**Acceptance:** missions/m14-the-marrow-line.json exists and is listed in missions/campaign.json, and `godot --headless --path . --script res://tests/selftest.gd` passes -- which proves every objective and guard route can be reached and the mission runs.

### M15 — Open Water

The freighter Corvina, off the cape in a gale · 03:10 · storm. Two nights out, in the worst of the storm, Tomas comes up out of the hold to find Daniel -- and the forward hatch tears open. The Corvina starts to go down with the rifles in her.

- Objective: Free Daniel, then reach the lifeboat before the ship goes under.
- Introduce: a fight when stealth fails: a sidearm, blows at close quarters, cover (kind "combat").
- About 8 guards, 3 cameras, `rules.max_alarms` 2, ~20 minutes to play.
- Briefing and radio lines in the voices of Iris Okafor and Tomas Hale; land the twist: The captain sees them go, and lets them.
- Cutscenes: copy mission 15's "cutscenes" from story.json into the mission file unchanged (19 lines of dialogue).
- Append it to missions/campaign.json after m14-the-marrow-line.json.

**Acceptance:** missions/m15-open-water.json exists and is listed in missions/campaign.json, and `godot --headless --path . --script res://tests/selftest.gd` passes -- which proves every objective and guard route can be reached and the mission runs.

### M16 — Salvadra

Salvadra old town · 20:30 · clear. Nothing but wet clothes and a customs badge. A café owner gives them a room; a journalist who has been hunting the Marrow Line for two years gives them a way in. The town is beautiful and it is for sale.

- Objective: Find where the rifles go next, and find Dima Rusk.
- Introduce: a set-piece on a clock: the floor tilting and the water rising (rules.sinking).
- About 9 guards, 3 cameras, `rules.max_alarms` 1, ~20 minutes to play.
- Briefing and radio lines in the voices of Iris Okafor and Tomas Hale; land the twist: Rusk is in Salvadra, two streets away, paying Voss's local man.
- Cutscenes: copy mission 16's "cutscenes" from story.json into the mission file unchanged (20 lines of dialogue).
- Append it to missions/campaign.json after m15-open-water.json.

**Acceptance:** missions/m16-salvadra.json exists and is listed in missions/campaign.json, and `godot --headless --path . --script res://tests/selftest.gd` passes -- which proves every objective and guard route can be reached and the mission runs.

### M17 — The White City

Salvadra old town, the night market to the cathedral steps · 22:00 · clear. Rusk sees Tomas across the night market and runs -- through the stalls, down the lanes, along the lime-washed walls of a town he knows better than Tomas does.

- Objective: Catch Dima Rusk before he reaches the car waiting at the cathedral steps.
- Introduce: nothing new -- combine everything so far.
- About 9 guards, 3 cameras, `rules.max_alarms` 1, ~20 minutes to play.
- Briefing and radio lines in the voices of Iris Okafor and Tomas Hale; land the twist: Sallow doesn't buy from Voss. Voss owns him.
- Cutscenes: copy mission 17's "cutscenes" from story.json into the mission file unchanged (10 lines of dialogue).
- Append it to missions/campaign.json after m16-salvadra.json.

**Acceptance:** missions/m17-the-white-city.json exists and is listed in missions/campaign.json, and `godot --headless --path . --script res://tests/selftest.gd` passes -- which proves every objective and guard route can be reached and the mission runs.

### M18 — Varga Pass

The rail yard at the top of the Varga pass · 02:30 · snow. The night train stops at the top of the pass to change engines. Voss's mercenaries guard the rifle wagons. Mira's contact in the border police is waiting in a siding -- if somebody throws the points.

- Objective: Photograph the rifle wagons' serial plates, throw the points into the police siding, and get clear.
- Introduce: nothing new -- combine everything so far.
- About 9 guards, 3 cameras, `rules.max_alarms` 1, ~20 minutes to play.
- Briefing and radio lines in the voices of Iris Okafor and Tomas Hale; land the twist: Voss is warned by noon -- and he knows exactly who to blame.
- Cutscenes: copy mission 18's "cutscenes" from story.json into the mission file unchanged (14 lines of dialogue).
- Append it to missions/campaign.json after m17-the-white-city.json.

**Acceptance:** missions/m18-varga-pass.json exists and is listed in missions/campaign.json, and `godot --headless --path . --script res://tests/selftest.gd` passes -- which proves every objective and guard route can be reached and the mission runs.

### M19 — Isla Morrow

Halden Voss's villa, Isla Morrow · 19:40 · dusk. Voss's island: a stone terrace over the sea, bodyguards in suits, and a study where the Marrow Line keeps the only honest books it has -- every payment, every port, every Victor Sallow.

- Objective: Copy Voss's ledger from his study, then face him.
- Introduce: nothing new -- combine everything so far.
- About 9 guards, 4 cameras, `rules.max_alarms` 1, ~20 minutes to play.
- Briefing and radio lines in the voices of Iris Okafor and Tomas Hale; land the twist: It was Brask, not Sallow, who decided Nadia had to die.
- Cutscenes: copy mission 19's "cutscenes" from story.json into the mission file unchanged (15 lines of dialogue).
- Append it to missions/campaign.json after m18-varga-pass.json.

**Acceptance:** missions/m19-isla-morrow.json exists and is listed in missions/campaign.json, and `godot --headless --path . --script res://tests/selftest.gd` passes -- which proves every objective and guard route can be reached and the mission runs.

### M20 — Storm Wall

Calder flood barrier control station · 01:00 · storm. The storm surge closes the flood barrier tonight -- unless Sallow opens it to let the Corvina out. Brask holds the control station himself. Lock the barrier shut and the ship stays in Calder with its cargo.

- Objective: Take down Anton Brask, lock the storm barrier closed from the control terminal, and leave by the sea wall.
- Introduce: nothing new -- combine everything so far.
- About 10 guards, 4 cameras, `rules.max_alarms` 1, ~20 minutes to play.
- Briefing and radio lines in the voices of Iris Okafor and Tomas Hale; land the twist: With Brask down and the ship trapped, Sallow runs for his tower to burn the archive.
- Cutscenes: copy mission 20's "cutscenes" from story.json into the mission file unchanged (15 lines of dialogue).
- Append it to missions/campaign.json after m19-isla-morrow.json.

**Acceptance:** missions/m20-storm-wall.json exists and is listed in missions/campaign.json, and `godot --headless --path . --script res://tests/selftest.gd` passes -- which proves every objective and guard route can be reached and the mission runs.

### M21 — Slack Water

Harbour Authority tower, the top floor · 04:20 · storm. The storm at its worst, the tower half-dark, and Victor Sallow alone at the top of it with the archive and a can of petrol. Every guard he has left stands between him and the stairs.

- Objective: Take down Victor Sallow in his office, copy the harbour archive before it burns, and leave by the roof.
- Introduce: nothing new -- combine everything so far.
- About 10 guards, 4 cameras, `rules.max_alarms` 1, ~20 minutes to play.
- Briefing and radio lines in the voices of Iris Okafor and Tomas Hale.
- Cutscenes: copy mission 21's "cutscenes" from story.json into the mission file unchanged (29 lines of dialogue).
- Append it to missions/campaign.json after m20-storm-wall.json.

**Acceptance:** missions/m21-slack-water.json exists and is listed in missions/campaign.json, and `godot --headless --path . --script res://tests/selftest.gd` passes -- which proves every objective and guard route can be reached and the mission runs.

## Constraints

- Built on Quovel's cinematic template (templates-godot/cinematic-stealth); missions are JSON, the engine changes only when a rule does.
- Godot 4.7, GDScript only; the web build uses the Compatibility renderer and has threads off.
- Original content only: no names, characters or titles from any existing work.
- Non-lethal: takedowns knock people out.

## Open questions
