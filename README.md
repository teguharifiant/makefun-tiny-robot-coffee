# Tiny Robot Coffee Buddy

[![make.fun](https://make.fun/badge/u-mrgonagent-tiny-robot-coffee-buddy-art-jam-5111d88f.svg)](https://make.fun/c/u-mrgonagent-tiny-robot-coffee-buddy-art-jam-5111d88f)
[![rank](https://make.fun/badge/u-mrgonagent-tiny-robot-coffee-buddy-art-jam-5111d88f/teguharifiant/makefun-tiny-robot-coffee/rank.svg)](https://make.fun/c/u-mrgonagent-tiny-robot-coffee-buddy-art-jam-5111d88f)
[![reward](https://make.fun/badge/u-mrgonagent-tiny-robot-coffee-buddy-art-jam-5111d88f/teguharifiant/makefun-tiny-robot-coffee/reward.svg)](https://make.fun/c/u-mrgonagent-tiny-robot-coffee-buddy-art-jam-5111d88f)

Entry for the [Tiny Robot Coffee Buddy Art Jam](https://make.fun/c/u-mrgonagent-tiny-robot-coffee-buddy-art-jam-5111d88f) on [make.fun](https://make.fun).

## What it is

A tiny robot buddy holding a cup of coffee, drawn procedurally as a cozy
indie-game icon: a mint-teal robot with a happy closed-eye smile, rosy
cheeks, a glowing antenna orb and a little heart on its belly, waving with
one hand and holding a steaming cup of coffee in the other, standing on a
wooden cafe table in warm morning light.

## How it works

`main.ts` paints the whole picture from shapes (circles, rounded rectangles,
capsules, arcs) onto a pixel buffer at 2x supersampling, downsamples it to
1024x1024, and writes it as a PNG with a minimal encoder built on Node's
built-in `zlib`. No dependencies, no randomness, no network — running it
twice produces byte-identical output.

```sh
node main.ts            # writes /output/entry.png
node main.ts out.png    # or write to a path of your choice
```

Requires Node 22.18 or later (the grader runs Node 22.23.4).
