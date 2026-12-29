# Mochi Curling

A complete curling match in the browser: Red (you) vs Yellow (CPU) over 4 ends,
4 stones each per end. Aim with the mouse, hold to charge weight, A/D sets the
curl, hold Space while sliding to sweep the stone farther and straighter.
Hammer throws last, closest stone to the button scores, free guard zone
protects the opening guards. Offline, no libraries, synthesised sound.

[![make.fun · best-curling-game-20261228-2125](https://make.fun/badge/best-curling-game-20261228-2125.svg)](https://make.fun/bounty/best-curling-game-20261228-2125?utm_source=github&utm_medium=readme&utm_campaign=best-curling-game-20261228-2125)
[![rank](https://make.fun/badge/best-curling-game-20261228-2125/yangzhid2020-ai/mochi-curling/rank.svg)](https://make.fun/bounty/best-curling-game-20261228-2125/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-curling-game-20261228-2125)
[![reward](https://make.fun/badge/best-curling-game-20261228-2125/yangzhid2020-ai/mochi-curling/reward.svg)](https://make.fun/bounty/best-curling-game-20261228-2125?utm_source=github&utm_medium=readme&utm_campaign=best-curling-game-20261228-2125)

## How to play

- Mouse aims; hold mouse or Space to charge weight, release to throw
- A / D (or arrow keys) sets rotation — clockwise curls right, counter-clockwise left, and the bend grows as the stone slows
- Hold Space or mouse while your stone slides to sweep: less friction, longer and straighter slide, brush trail on the ice
- P pause, M mute, R restart

## Physics notes

Ice friction is a constant bite plus speed-proportional drag, so stones shed
speed fast then glide out. Curl acceleration rises as speed falls. Sweeping
cuts friction (never adds speed) and straightens the line. Stone collisions
are equal-mass elastic with restitution; hog-line and out-of-play stones are
removed; scoring counts only stones inside the opponent's best.
