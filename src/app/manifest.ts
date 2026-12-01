import type { MetadataRoute } from "next";

/** Lets the app be added to a phone's home screen and open like a native app. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "LOAFY Ops",
    short_name: "LOAFY Ops",
    start_url: "/",
    display: "standalone",
    background_color: "#fafaf9",
    theme_color: "#1f4d3a",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
