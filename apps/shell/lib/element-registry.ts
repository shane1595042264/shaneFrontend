import type { ElementConfig } from "@shane/types";

/**
 * Element registry — auto-discovers elements from route manifests.
 *
 * To add a new element:
 * 1. Create app/<route>/manifest.ts exporting an ElementConfig
 * 2. Add one import line below
 * That's it. No DB seed, no API call.
 */

import journalManifest from "@/app/journal/manifest";
import rngCapitalistManifest from "@/app/rng-capitalist/manifest";
import knowledgeManifest from "@/app/knowledge/manifest";
import tripsManifest from "@/app/trips/manifest";
import whoOwesMeManifest from "@/app/who-owes-me/manifest";
import practiceManifest from "@/app/practice/manifest";
import vocabularyManifest from "@/app/vocabulary/manifest";
import skincareManifest from "@/app/skincare/manifest";
import scoreboardManifest from "@/app/scoreboard/manifest";
import coursesManifest from "@/app/courses/manifest";
import documentationManifest from "@/app/docs/manifest";
import blogManifest from "@/app/blog/manifest";
import veilManifest from "@/app/veil/manifest";
import artDeskManifest from "@/app/art-desk/manifest";
import humorManifest from "@/app/humor/manifest";
import wheelManifest from "@/app/wheel/manifest";
import mayorlyManifest from "@/app/mayorly/manifest";

// External links and coming-soon elements that don't have route folders
const externalElements: ElementConfig[] = [
  {
    id: "hardcore",
    symbol: "Hc",
    name: "Hardcore",
    category: "gaming",
    type: "internal",
    status: "coming-soon",
    description: "Minecraft Hardcore World",
  },
  {
    id: "inventory",
    symbol: "In",
    name: "Inventory",
    category: "tools",
    type: "internal",
    status: "coming-soon",
    description: "Wardrobe & item tracker",
  },
  {
    id: "github",
    symbol: "Gh",
    name: "GitHub",
    category: "projects",
    type: "external",
    url: "https://github.com/shane1595042264",
    status: "live",
    description: "GitHub profile & repos",
  },
  {
    id: "youtube",
    symbol: "Yt",
    name: "YouTube",
    category: "creative",
    type: "external",
    url: "https://www.youtube.com/@mr.doubleplus8206",
    status: "live",
    description: "YouTube channel",
  },
  {
    id: "bilibili",
    symbol: "Bl",
    name: "Bilibili",
    category: "creative",
    type: "external",
    url: "https://space.bilibili.com/453338854?spm_id_from=333.1007.0.0",
    status: "live",
    description: "Bilibili channel",
  },
  {
    id: "linkedin",
    symbol: "Li",
    name: "LinkedIn",
    category: "professional",
    type: "external",
    url: "https://www.linkedin.com/in/shane-juntao-li/",
    status: "live",
    description: "LinkedIn profile",
  },
  {
    id: "nibbler",
    symbol: "Nb",
    name: "Nibbler",
    category: "creative",
    type: "external",
    url: "https://nibbook.com",
    status: "live",
    description: "AI-powered book reader. Reading captures vocab into the knowledge base.",
  },
  {
    id: "wattpad",
    symbol: "Wp",
    name: "Wattpad",
    category: "creative",
    type: "external",
    url: "https://www.wattpad.com/user/JuntaoLi",
    status: "live",
    description: "Wattpad profile & stories",
  },
];

/** All registered elements — internal manifests + external/coming-soon */
export const allElements: ElementConfig[] = [
  journalManifest,
  rngCapitalistManifest,
  knowledgeManifest,
  tripsManifest,
  whoOwesMeManifest,
  practiceManifest,
  vocabularyManifest,
  skincareManifest,
  scoreboardManifest,
  coursesManifest,
  documentationManifest,
  blogManifest,
  veilManifest,
  artDeskManifest,
  humorManifest,
  wheelManifest,
  mayorlyManifest,
  ...externalElements,
];
