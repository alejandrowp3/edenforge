// GENERATED from edenforge.tokens.json by scripts/tokens.ts. Do not edit by hand.
export const fxTokens = {
  "maxParticles": 14,
  "burst": {
    "owned": {
      "n": 9,
      "colors": [
        "#2F6F72",
        "#7FC6C9",
        "#C9A55E"
      ],
      "dist": 44,
      "size": 5
    },
    "awaken": {
      "n": 9,
      "colors": [
        "#F3DE9F",
        "#C9A55E",
        "#FFF6DA",
        "#E3CB8F"
      ],
      "dist": 130,
      "size": 10,
      "star": true
    },
    "awakenTap": {
      "n": 5,
      "colors": [
        "#F3DE9F",
        "#C9A55E"
      ],
      "dist": 30,
      "size": 5
    },
    "tileStar": {
      "n": 12,
      "colors": [
        "#F3DE9F",
        "#C9A55E",
        "#FFF6DA"
      ],
      "dist": 54,
      "size": 8,
      "star": true
    },
    "seat": {
      "n": 10,
      "colors": [
        "#F3DE9F",
        "#C9A55E",
        "#FFF6DA"
      ],
      "dist": 70,
      "size": 6
    },
    "publish": {
      "n": 14,
      "colors": [
        "#F3DE9F",
        "#C9A55E",
        "#FFF6DA",
        "#7FC6C9"
      ],
      "dist": 90,
      "size": 9,
      "star": true
    }
  },
  "duration": {
    "shine": 900,
    "halo": 1000,
    "seatHalo": 800,
    "ring": 620,
    "settle": 260
  },
  "curve": {
    "settle": {
      "stiffness": 260,
      "damping": 24,
      "use": "Layout glides: seats, tiles, balance bar"
    },
    "lift": {
      "stiffness": 420,
      "damping": 16,
      "use": "Selection lift and landing"
    },
    "seal": {
      "stiffness": 560,
      "damping": 13,
      "use": "Ownership seal"
    },
    "star": {
      "stiffness": 420,
      "damping": 9,
      "use": "Stellar Awakening star"
    },
    "stamp": {
      "stiffness": 460,
      "damping": 17,
      "use": "Publication stamp"
    },
    "copy": {
      "stiffness": 600,
      "damping": 18,
      "use": "Copy link feedback"
    }
  }
} as const;
