# Gamestr listing submission

The publisher maintains [game.json](../game.json) and serves it at
[/game.json](https://hang-on-fren.playechoseven.com/game.json). Its controller
profile supplies the game's phone controls. Catalogue support for the
proposed game definition extension remains unconfirmed.

## Metadata

| Field | Value |
| --- | --- |
| Name | Hang On, Fren |
| Developer | The Crypto Donkey |
| Game identifier | `hangonfren` |
| Tagline | Five rivals. Ten regions. One Grand Tour. |
| Description | Race a Vespa along the Amalfi Coast, take on five rivals in the Grand Tour, or beat a friend’s ghost in the 4.2 km Daily Fren. |
| Play URL | https://hang-on-fren.playechoseven.com/ |
| Icon (512×512) | https://hang-on-fren.playechoseven.com/icons/icon-512.png |
| Banner | https://hang-on-fren.playechoseven.com/art/title-art-orig.webp |
| Genres | arcade, racing, casual |
| Platform | Web on desktop and mobile, PWA |
| Controls | Keyboard, gamepad, touch and paired phone |

## Score signing

Riders authorise the claim request with NIP-98 using a guest or personal
Nostr key. The service checks plausibility, signs accepted scores with the
game key and publishes improvements per address. The napplet keeps scores local.

| Field | Value |
| --- | --- |
| Game npub | `npub12ycjmydvdlrwx5q9cgm9dv80lg2eez0ykg09dcz56kh49tw8cfeqnap6qw` |
| Game public key | `51312d91ac6fc6e35005c23656b0effa159c89e4b21e56e054d5af52adc7c272` |
| Event | Kind 30762, `game=hangonfren`, `state=final`, rider public key in `p`, one-based `level` |
| Address | `d=hangonfren:<player-pubkey>:<level-key>` using [tour and daily keys](deployment.md#roll-out-scoreboard-v2-before-activating-the-client) |
| Default write relays | main.relay.gamestr.io, relay.trotters.cc, nos.lol, relay.damus.io, relay.nostr.band, relay.primal.net, relay.ditto.pub |

## Ready-to-send message

Hi, I'd like to list Hang On, Fren (`hangonfren`) on Gamestr. It's a free
Vespa racer with a 42 km Grand Tour, five rivals and a 4.2 km Daily Fren.
Play at https://hang-on-fren.playechoseven.com/

Could you register the game key for the verified badge? Our claim service
checks each run before signing kind 30762 scores with
`npub12ycjmydvdlrwx5q9cgm9dv80lg2eez0ykg09dcz56kh49tw8cfeqnap6qw`.

The genres are arcade, racing and casual. Here are the
[512×512 icon](https://hang-on-fren.playechoseven.com/icons/icon-512.png)
and [banner](https://hang-on-fren.playechoseven.com/art/title-art-orig.webp).
