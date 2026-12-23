import Constants from "expo-constants";

const appVariant = Constants.expoConfig?.extra?.appVariant;

export const HEUREL_BRAND_MARK_SOURCE =
  appVariant === "development"
    ? require("../../../../assets/dev/blueprint-web-apple-touch-180.png")
    : appVariant === "preview"
      ? require("../../../../assets/nightly/nightly-web-apple-touch-180.png")
      : require("../../../../assets/prod/heurel-black-web-apple-touch-180.png");
