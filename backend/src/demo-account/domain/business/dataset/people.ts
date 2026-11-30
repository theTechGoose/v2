/** REQ-1178 — the services the crews do, the seventeen workers and the four crews (the brief's table). */
import type {
  DemoCrew,
  DemoService,
  DemoWorker,
} from "../../../dto/dataset.ts";

export const SERVICES: DemoService[] = [
  {
    key: "deck-porch",
    name: "Deck & porch carpentry",
    description: "Deck boards, joists, railings, steps and porch restoration.",
  },
  {
    key: "interior-painting",
    name: "Interior painting",
    description: "Walls, ceilings and trim: prep, prime and two finish coats.",
  },
  {
    key: "tile-flooring",
    name: "Tile & flooring",
    description:
      "Tile, backsplash, vinyl plank and hardwood, subfloor prep included.",
  },
  {
    key: "roofing-siding",
    name: "Roofing & siding",
    description:
      "Roof repairs, tear-off and disposal, house wrap, fiber-cement siding.",
  },
  {
    key: "fencing-gates",
    name: "Fencing & gates",
    description:
      "Steel, wood and ornamental fencing, gates, posts and gate operators.",
  },
  {
    key: "concrete-flatwork",
    name: "Concrete & flatwork",
    description: "Driveways, walkways, steps and crack sealing.",
  },
  {
    key: "landscaping-drainage",
    name: "Landscaping & drainage",
    description: "Grading, French drains, irrigation and planting beds.",
  },
  {
    key: "cabinets-finish",
    name: "Cabinets & finish carpentry",
    description: "Cabinet installs, countertops, closets, trim and millwork.",
  },
  {
    key: "lighting-electrical",
    name: "Lighting & electrical finish",
    description:
      "Fixtures, recessed lighting, dimmers and detectors (licensed sub).",
  },
  {
    key: "doors-waterproofing",
    name: "Doors & waterproofing",
    description:
      "Door restoration, hardware, thresholds, sill and stoop waterproofing.",
  },
];

export const WORKERS: DemoWorker[] = [
  {
    key: "cyclops",
    name: "Cyclops",
    role: "foreman",
    crew: "x-team",
    language: "en",
  },
  {
    key: "iceman",
    name: "Iceman",
    role: "worker",
    crew: "x-team",
    language: "en",
  },
  {
    key: "colossus",
    name: "Colossus",
    role: "worker",
    crew: "x-team",
    language: "en",
  },
  {
    key: "nightcrawler",
    name: "Nightcrawler",
    role: "worker",
    crew: "x-team",
    language: "en",
  },
  {
    key: "kitty-pryde",
    name: "Kitty Pryde",
    role: "worker",
    crew: "x-team",
    language: "en",
  },
  {
    key: "iron-man",
    name: "Iron Man",
    role: "foreman",
    crew: "armor",
    language: "en",
  },
  {
    key: "war-machine",
    name: "War Machine",
    role: "worker",
    crew: "armor",
    language: "en",
  },
  {
    key: "vision",
    name: "Vision",
    role: "worker",
    crew: "armor",
    language: "en",
  },
  {
    key: "falcon",
    name: "Falcon",
    role: "worker",
    crew: "armor",
    language: "es",
  },
  {
    key: "spider-man",
    name: "Spider-Man",
    role: "foreman",
    crew: "neighborhood",
    language: "en",
  },
  {
    key: "miles-morales",
    name: "Miles Morales",
    role: "worker",
    crew: "neighborhood",
    language: "es",
  },
  {
    key: "ms-marvel",
    name: "Ms. Marvel",
    role: "worker",
    crew: "neighborhood",
    language: "en",
  },
  {
    key: "kate-bishop",
    name: "Kate Bishop",
    role: "worker",
    crew: "neighborhood",
    language: "en",
  },
  {
    key: "mr-fantastic",
    name: "Mr. Fantastic",
    role: "foreman",
    crew: "fantastic",
    language: "en",
  },
  {
    key: "invisible-woman",
    name: "Invisible Woman",
    role: "worker",
    crew: "fantastic",
    language: "en",
  },
  {
    key: "human-torch",
    name: "Human Torch",
    role: "worker",
    crew: "fantastic",
    language: "en",
  },
  {
    key: "the-thing",
    name: "The Thing",
    role: "worker",
    crew: "fantastic",
    language: "en",
  },
];

export const CREWS: DemoCrew[] = [
  {
    key: "x-team",
    name: "X-Team Renovations",
    color: "#1D4ED8",
    foreman: "cyclops",
    members: ["cyclops", "iceman", "colossus", "nightcrawler", "kitty-pryde"],
    services: [
      "roofing-siding",
      "interior-painting",
      "deck-porch",
      "tile-flooring",
      "cabinets-finish",
    ],
  },
  {
    key: "armor",
    name: "Armor & Infrastructure",
    color: "#B91C1C",
    foreman: "iron-man",
    members: ["iron-man", "war-machine", "vision", "falcon"],
    services: [
      "fencing-gates",
      "concrete-flatwork",
      "landscaping-drainage",
      "lighting-electrical",
    ],
  },
  {
    key: "neighborhood",
    name: "Neighborhood Repairs",
    color: "#E11D48",
    foreman: "spider-man",
    members: ["spider-man", "miles-morales", "ms-marvel", "kate-bishop"],
    services: [
      "deck-porch",
      "tile-flooring",
      "doors-waterproofing",
      "interior-painting",
    ],
  },
  {
    key: "fantastic",
    name: "Fantastic Finishers",
    color: "#7C3AED",
    foreman: "mr-fantastic",
    members: ["mr-fantastic", "invisible-woman", "human-torch", "the-thing"],
    services: ["cabinets-finish", "tile-flooring", "lighting-electrical"],
  },
];
