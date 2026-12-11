import type { ImageSourcePropType } from "react-native";

export const VIDEO_CHARACTER_CATALOG = [
  {
    id: "forest-sprites",
    title: "Petites fées",
    description: "Deux êtres féeriques ailés dans une forêt mystérieuse.",
    image: require("./forest-sprites.jpg") as ImageSourcePropType,
  },
  {
    id: "rikole",
    title: "Rikole",
    description: "Une loutre expressive, en débardeur clair et short bleu.",
    image: require("./rikole.jpg") as ImageSourcePropType,
  },
  {
    id: "rikole-gorilla",
    title: "Rikole & gorille",
    description: "Rikole et son ami gorille, assis côte à côte.",
    image: require("./rikole-gorilla.jpg") as ImageSourcePropType,
  },
  {
    id: "rikole-mission",
    title: "Mission Rikole",
    description: "Rikole et son ami en tenues de mission.",
    image: require("./rikole-mission.jpg") as ImageSourcePropType,
  },
  {
    id: "publicite-produit",
    title: "Publicité de produit",
    description: "Un flacon doré élégant sur une pierre chaude, éclairé comme dans une publicité.",
    image: require("./publicite-produit.jpg") as ImageSourcePropType,
  },
  {
    id: "faire-un-film",
    title: "Faire un film",
    description: "Un héros souriant au coucher du soleil, plan de cinéma au visage net.",
    image: require("./faire-un-film.jpg") as ImageSourcePropType,
  },
] as const;

export type VideoCharacterId = (typeof VIDEO_CHARACTER_CATALOG)[number]["id"];
