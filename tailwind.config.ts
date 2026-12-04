import type { Config } from "tailwindcss";
import defaultColors from "tailwindcss/colors";

// Dark mode: mirror a palette (50<->950, 100<->900 …) so light utilities become dark.
const mirror = (p: Record<string, string>) => {
  const keys = Object.keys(p);
  return Object.fromEntries(keys.map((k, i) => [k, p[keys[keys.length - 1 - i]]]));
};

const config: Config = {
  content: [
    "./app/**/*.{ts,tsx}",
    "./components/**/*.{ts,tsx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        display: ["var(--font-inter)", "system-ui", "Arial", "sans-serif"], // one sans family for headings and body
        sans: ["var(--font-inter)", "system-ui", "sans-serif"],
        mono: ["var(--font-inter)", "system-ui", "Arial", "sans-serif"], // labels use the sans too (tabular figures via CSS)
      },
      // Palettes are mirrored (50<->950 …) for permanent dark mode.
      colors: {
        amber: mirror(defaultColors.amber),
        // Teal — primary
        teal: {
          50: "#0c2624",
          100: "#19403e",
          200: "#1c4d4a",
          300: "#21605c",
          400: "#287872",
          500: "#349990",
          600: "#52b3a6",
          700: "#82cdc1",
          800: "#b1e3d9",
          900: "#d7f1ec",
          950: "#effaf8",
        },
        // Soft coral — accent
        coral: {
          50: "#41130a",
          100: "#772c1e",
          200: "#8f2f1d",
          300: "#ad351f",
          400: "#cf4127",
          500: "#e35d45",
          600: "#f08470",
          700: "#f7b1a2",
          800: "#fbd3ca",
          900: "#fde7e2",
          950: "#fef4f2",
        },
        // Neutral greys (dark mode, high contrast: 400+ is readable text)
        ink: {
          50: "#121212",
          100: "#1e1e1e",
          200: "#2c2c2c",
          300: "#444444",
          400: "#a0a0a0",
          500: "#b8b8b8",
          600: "#cccccc",
          700: "#dddddd",
          800: "#ebebeb",
          900: "#f5f5f5",
          950: "#ffffff",
        },
      },
      fontSize: {
        // Editorial display sizes
        "display-xl": ["2.25rem", { lineHeight: "1.2", letterSpacing: "-0.01em" }],
        "display-lg": ["2rem", { lineHeight: "1.2", letterSpacing: "-0.01em" }],
        "display-md": ["1.75rem", { lineHeight: "1.25", letterSpacing: "-0.01em" }],
        "display-sm": ["1.375rem", { lineHeight: "1.3", letterSpacing: "-0.005em" }],
      },
      backdropBlur: {
        "xs": "2px",
        "4xl": "72px",
      },
      animation: {
        "fade-up": "fadeUp 0.7s cubic-bezier(0.16, 1, 0.3, 1) forwards",
        "fade-in": "fadeIn 0.6s ease-out forwards",
        "float": "float 8s ease-in-out infinite",
        "pulse-glow": "pulseGlow 3s ease-in-out infinite",
        "shimmer": "shimmer 2.5s linear infinite",
      },
      keyframes: {
        fadeUp: {
          "0%": { opacity: "0", transform: "translateY(20px)" },
          "100%": { opacity: "1", transform: "translateY(0)" },
        },
        fadeIn: {
          "0%": { opacity: "0" },
          "100%": { opacity: "1" },
        },
        float: {
          "0%, 100%": { transform: "translateY(0px) translateX(0px)" },
          "50%": { transform: "translateY(-12px) translateX(6px)" },
        },
        pulseGlow: {
          "0%, 100%": { opacity: "0.4" },
          "50%": { opacity: "0.7" },
        },
        shimmer: {
          "0%": { backgroundPosition: "-200% 0" },
          "100%": { backgroundPosition: "200% 0" },
        },
      },
      boxShadow: {
        // Flat UI: shadow utilities are no-ops.
        "glass-sm": "none",
        "glass": "none",
        "glass-lg": "none",
        "soft": "none",
      },
      letterSpacing: { widest: "0.04em" },
    },
  },
  plugins: [],
};

export default config;
