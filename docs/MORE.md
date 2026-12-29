# More

The lock ([firebreak-door](../contracts/firebreak-door)) is the product. Everything else we built is here, and nothing was deleted.

- **The switch** ([firebreak-switch](../contracts/firebreak-switch)): lets a pool whose admin can only set the status use the lock, for new loans only. [SWITCH.md](SWITCH.md)
- **The guardian, or emergency stop** ([firebreak-guardian](../contracts/firebreak-guardian)): an older, separate tool that ends new loans after a bad price. A prepared attacker [can be faster](RACE.md). [INSTALL.md](INSTALL.md)
- **The policy engine** ([firebreak-policy](../contracts/firebreak-policy)): holds each asset's price rule, which the lock asks. [ARCHITECTURE.md](ARCHITECTURE.md)
- **The memory feed** ([firebreak-feed](../contracts/firebreak-feed)): below.
- **The earlier lock**, which still runs its pools and log: [EARLIER.md](EARLIER.md), [ATTACK-LOG.md](ATTACK-LOG.md)
- **The archive on the site**, with the census and other tries: [#/archive](https://firebreak-stellar.vercel.app/#/archive)

## The memory feed

**Why not just a better price feed?** A feed that reads three sources follows two that lie. In [our simulation](WHY-NOT-A-FEED.md#with-three-sources) of two such hours, a pool lost $11.46 million with such a feed and $1.34 million with the lock, there without its second check. The lock's hourly ceiling kept the loss smaller. Same lie, no app changed: a new pool whose price feed is [a price feed of ours that remembers its last prices](../deployments/testnet-memory-feed.json). It gives no price when the check refuses or prices moved over 15% in about 95 minutes. A real move over 15% silences it too, and while it is silent nobody can borrow, take out security or start a liquidation. A slow lie, one under 15%, or one that outlasts the window passes. Only new pools can use it. Testnet only, unaudited, nobody uses it.
