import next from "eslint-config-next";
const config = [
  ...next,
  { ignores: ["artifacts/**", "cache/**", ".next/**", "var/**", "node_modules/**", "types/**"] },
  { rules: { "@next/next/no-img-element": "off" } },
];
export default config;
