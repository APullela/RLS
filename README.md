# Camera Tag

Real-world laser tag in a mobile web page. Your phone's camera is the scope, the screen shows a crosshair, and other players are the targets. Last player standing wins.

**Play it: https://camera-tag.vercel.app**

## Play

1. Open https://camera-tag.vercel.app on your phone.
2. One person taps **Host a game** and shares the 5-letter code or the invite link.
3. Everyone else enters the code and taps **Join**.
4. Each player taps **Enable camera, location & compass**, picks a colour and wears something that colour on their chest.
5. The host picks starting HP and taps **Start game**.
6. Put the crosshair on another player and press **FIRE**. Each hit takes 10 HP; at 0 you're out.

Play outdoors with players spread out at least 5–10 m apart. Up to 6 players per game (one per colour).

## How a hit is decided

All three checks come from sensors, never from what a player says:

1. **Camera:** a person-detection model (COCO-SSD, running on the phone) must see a person under the crosshair.
2. **GPS + compass:** the host's phone checks which players stand in the direction the shooter's camera faced. The allowed error grows with GPS uncertainty and shrinks with distance.
3. **Shirt colour:** the dominant colour on the person's chest must match a player in that direction.
   - If the colour is unreadable (black, white, patterned) or halfway between two players' colours, GPS alone decides, and only when one player is clearly the closest to the aim.
   - Anything else is a miss.

The host's phone is the referee. Positions go only to the host, never to other players. The host ignores impossible GPS jumps (faster than 15 m/s) and enforces a fire-rate limit.

## How it's built

- Static site, no build step: `index.html`, `style.css`, `js/`.
- **Networking:** peer-to-peer WebRTC with [PeerJS](https://peerjs.com/). The host's phone is the room; the join code is its peer id. The free PeerJS cloud server only introduces phones to each other. Anyone can host, with no server or account to run.
- **Vision:** TensorFlow.js + COCO-SSD (`lite_mobilenet_v2`), loaded from a CDN.
- **Rules:** [js/rules.js](js/rules.js) is pure logic with no DOM or network, so it can be tested in Node.

| File | Does |
| --- | --- |
| [js/app.js](js/app.js) | Screens, HUD, firing, and the host's referee logic |
| [js/rules.js](js/rules.js) | Hit decision, bearings, distances, colours |
| [js/vision.js](js/vision.js) | Person detection under the crosshair, shirt-colour reading |
| [js/sensors.js](js/sensors.js) | Camera compass heading, GPS |
| [js/net.js](js/net.js) | PeerJS rooms, join codes |
| [js/sound.js](js/sound.js) | Synthesized sound effects |

## Run locally

```sh
python3 -m http.server 8765
node tests/rules.test.mjs
```

`localhost` counts as secure, so the camera works on your computer. A phone needs `https://`: deploy the folder to any static host (Vercel, Netlify, GitHub Pages on a public repo).

## Known limits

- GPS is accurate to roughly 3–10 m outdoors and much worse indoors, so the game is meant for open outdoor spaces.
- Phone compasses drift. Wave the phone in a figure 8 before playing.
- Hits count through walls and trees if the camera still sees the person.
- Similar colours (for example Cyan and Blue) can be confused in poor light. Pick colours far apart when possible.
- If the host's phone leaves or loses signal, the game ends for everyone.
- Every phone runs the game code, so someone who edits it in their browser could send fake shots. Stopping that fully would need a central server.
