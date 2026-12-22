# Camera Tag

Real-world laser tag in a mobile web page. Your phone's camera is the scope, the screen shows a crosshair, and other players are the targets.

**Play it: https://camera-tag.vercel.app**

## Play

1. Open https://camera-tag.vercel.app on your phone (in Safari or Chrome, not an in-app browser).
2. One person taps **Host a game** and shares the 5-letter code, the invite link or the QR code.
3. Everyone else enters the code and taps **Join**. Host and Join ask for camera, location and motion access straight away.
4. Pick a weapon and the colour of the shirt you have on: tap one of six colours, slide to the exact shade, or tap **Match my shirt with the camera** to read it through the front camera.
5. The host picks the mode and settings and taps **Start game** once everyone shows **Ready**.
6. Everyone gets a few seconds to spread out. Then put the crosshair on another player and press **FIRE**.

Play outdoors with players at least 10 m apart. Up to 6 players per game. No two players can pick colours the camera might mix up: the lobby shades colours too close to someone else's, and the host turns them down.

A friend who arrives mid-round is told to wait and comes back with the code filled in. The host can tap **End round for everyone** in the menu to bring everyone back to the lobby and let them in.

Tap **Practice solo** on the home screen to play on your own: a 90-second drone hunt. Drones appear at real compass directions and heights around you (find them on the radar and compass); shoot down as many as you can to beat your best. Small blue scouts are quick and add 5 s to the clock; big red heavies take a beating and count 3. Anyone the camera sees also counts as a target.

## Modes

| Mode | Rules |
| --- | --- |
| Elimination | One life. Last player (or team) standing wins. |
| Deathmatch | Respawn after 10 s with 5 s of protection. Most kills when time runs out wins. |
| Battle royale | One life, and the play area (a GPS circle) shrinks. Standing outside it costs HP. |
| Gun game | Respawns. Every kill swaps your weapon for the next: Rifle → SMG → Shotgun → Sniper → Pistol. The first kill with the pistol wins. |
| King of the hill | Respawns. When the fight starts, a 12 m GPS circle appears in the middle of where the players spread to, so nobody can wait on it. Every second you hold it alone (or only your team does) scores a second; nobody scores while it is contested. First to 60 s wins, or the most when time runs out. |

The host can also set starting HP, the time limit, the zone size, the spread-out time, **Alpha vs Bravo** teams (no friendly fire) and supply drops.

## Weapons and items

| Weapon | Good at |
| --- | --- |
| Rifle | All-rounder, full auto, 2× sight |
| SMG | Close range, very fast fire |
| Shotgun | Huge damage up close, forgiving aim |
| Sniper | Long range, 4× and 8× scope, big headshots |
| Pistol | Precise, fast reload |

- **Scopes:** the rifle and sniper have a Scope button that steps through their zoom levels. It zooms the phone's own camera where the browser allows it (the telephoto lens on recent iPhones and many Androids) and enlarges the picture for the rest.
- Your gun sits in the bottom corner: a blocky 3D model that kicks when you fire, drops its magazine when you reload and sways as you turn.
- Damage falls off with distance. Headshots (the top of the detected person) deal more.
- Magazines run out: tap the ammo circle to reload.
- Everyone also carries a **pistol**: tap your weapon's name to swap (half a second; each weapon keeps its magazine). Gun game has no swapping.
- **Medkits** heal 40 HP over 3 s; getting hit cancels the heal.
- **Grenades:** hold to charge the throw distance (8–40 m), release to throw in the direction you face. The target gets a warning with an arrow.
- **Supply drops** appear on the compass. Walk within 8 m to claim armour plus a bonus item.
- Three kills in a row unlock a **scan** that shows enemies on your compass.
- In team games your **teammates** show on your radar and compass with their distance. Enemies never do, except through a scan.
- **Ping** (team games) marks the direction you face for your teammates: a line from where you stand on their radar, a marker on their compass and a line in their feed.
- **Incoming fire:** a shot aimed roughly your way that misses you is heard going past, and a yellow arc shows where it came from.
- **Target ID:** when the camera reads a shirt colour under the crosshair, the name of the player wearing it shows above (green, with a green crosshair, for a teammate).
- A dropped connection gets 45 s to rejoin before the player is out.
- **Kill cam:** each eliminating shot sends a stamped photo of the moment to the player who was hit. The photo of the round's final kill goes to everyone, and each player's own kill photos appear on their results screen. Photos are held in memory only and go only to the phones in the game.
- **Bounty:** three kills in a row put a bounty on a player. Every 10 s their enemies see roughly where they are: a 30° sector on the radar and a mark on the compass, to the nearest 10 m. Whoever takes them down gets 25 HP and a full magazine.
- **Medals** pop up under the crosshair for a kill: First blood, Payback (on whoever last took you out), Bounty claimed, Headshot and Long shot (50 m or more).
- Round wins add up across a session and show as a trophy count in the lobby and results.
- **Your record** on the home screen keeps lifetime wins, kills, K/D, accuracy, longest hit and the drone-hunt best. It is stored on that phone only.
- **Share result** on the results screen makes a picture of the round (winner, final shot, standings) for a group chat.
- An **announcer voice** (the phone's own speech engine) calls the start, streaks, level-ups, supply drops and the result. Turn it off in the menu.

## How a hit is decided

Every check comes from sensors, never from what a player says:

1. **Camera:** a person-detection model (COCO-SSD, running on the phone) must see a person under the crosshair, or part of one: someone half hidden, or skin (an arm or a face round a corner). The crosshair turns red for a person and amber for part of one.
2. **GPS + compass:** the host's phone checks which players stand in the direction the shooter's camera faced. The allowed error grows with GPS uncertainty and with the weapon's spread.
3. **Shirt colour** tells players apart. The camera reads the dominant colour on the person's chest, in sun or shade. Skin is left out, so an arm across the chest doesn't read as an orange shirt.

The host decides in this order:

- **The colour names a player in that direction:** that player is hit, even if someone else stands close by.
- **GPS alone:** otherwise, the one player clearly closest to the aim (20° clear of the next) is hit, whatever colour the camera read. A shirt in deep shadow, a jacket over it, skin or a stranger's shirt doesn't cancel the hit.
- **The colour names a player a little further off:** if GPS can't decide, a colour that names a player up to twice the usual allowance away (at most 70°) still hits them. This covers a phone whose GPS or compass is further out than it says.
- **Anything else is a miss:** nobody in that direction, or two players too close to tell apart.

Part of a person is decided by GPS alone, and the aim must be within three quarters of the usual allowance. It never counts as a headshot. In team games everyone counts when the host decides whom you aimed at, so a teammate standing in front of an enemy blocks the shot.

The host's phone is the referee. Positions go only to the host, never to other players. The host ignores impossible GPS jumps (faster than 15 m/s), enforces each weapon's fire rate and tracks everyone's ammo.

Two players' colours must be at least 40° apart on the colour wheel, so the camera can tell them apart.

Use **Test aim & shirt colours** in the lobby to see what the camera reads before a round.

## If access is blocked

Host and Join ask for the camera, location and motion sensors. If one is refused, the lobby says which one and where to allow it for your phone and browser:

- **Ask again** asks once more and comes back by itself after you change a setting.
- **Reload and ask again** appears when the browser only applies a change after a reload. It brings you straight back into your game or practice and asks again; a host gets a new game and code.
- If the site is allowed but location is still refused, the block is the phone's own setting. On iPhone that is Settings → Privacy & Security → Location Services → Safari Websites → While Using the App.

## How it's built

- Static site, no build step: `index.html`, `style.css`, `js/`.
- **Networking:** peer-to-peer WebRTC with [PeerJS](https://peerjs.com/). The host's phone is the room; the join code is its peer id. The free PeerJS cloud server only introduces phones to each other. Anyone can host, with no server or account to run.
- **Vision:** TensorFlow.js + COCO-SSD (`lite_mobilenet_v2`), loaded from a CDN.
- **Referee:** [js/referee.js](js/referee.js) holds every game rule and has no DOM or network, so it is tested in Node.
- **Look:** the brand sheet at the top of [style.css](style.css) sets every colour, type size and space.

| File | Does |
| --- | --- |
| [js/app.js](js/app.js) | Screens, lobby, HUD, firing, results |
| [js/referee.js](js/referee.js) | The host's game state: joins, shots, damage, modes, teams, grenades, drops, reconnects |
| [js/rules.js](js/rules.js) | Weapons, modes, the hit decision, bearings, distances, colours |
| [js/vision.js](js/vision.js) | Person and head detection under the crosshair, shirt-colour reading |
| [js/sensors.js](js/sensors.js) | Camera compass heading, GPS |
| [js/permissions.js](js/permissions.js) | Camera, location, motion and model checks, with fixes per platform |
| [js/net.js](js/net.js) | PeerJS rooms, join codes, the local stand-in used by practice |
| [js/art.js](js/art.js) | Icons and the topographic background |
| [js/guns3d.js](js/guns3d.js) | The blocky 3D guns: menu pictures and the gun in your hands |
| [js/card.js](js/card.js) | The shareable results picture |
| [js/sound.js](js/sound.js) | Synthesized sound effects |

## Run locally

```sh
python3 -m http.server 8765
node tests/rules.test.mjs
node tests/referee.test.mjs
```

`localhost` counts as secure, so the camera works on your computer. A phone needs `https://`: deploy the folder to any static host (Vercel, Netlify, GitHub Pages on a public repo).

## Known limits

- GPS is accurate to roughly 3–10 m outdoors and much worse indoors, so the game is meant for open outdoor spaces.
- Phone compasses drift. Wave the phone in a figure 8 before playing.
- Hits count through walls and trees if the camera still sees the person.
- Black, white, grey, patterned or skin-toned shirts can't be read; GPS alone then decides. Shade is fine. Plain, bright shirts work best.
- Something small and skin-coloured under the crosshair (a tan dog, a bag, a wooden post) can count as part of someone. GPS alone then decides, so it only hits a player who really stands that way. A wall or floor that colour doesn't count.
- Camera zoom depends on the browser exposing it. Elsewhere scopes enlarge the picture instead, which looks softer.
- There is no relay (TURN) server, so phones must reach each other directly. Some mobile networks block that; the join screen then says so. The fix is to have everyone join one phone's hotspot (or the same Wi-Fi).
- The game lives on the host's phone: if the host closes it, the round ends for everyone. Short signal drops are fine: players keep retrying the host for a minute, and the host keeps a dropped player's HP and spot for 45 s.
- Every phone runs the game code, so someone who edits it in their browser could send fake shots. Stopping that fully would need a central server.
