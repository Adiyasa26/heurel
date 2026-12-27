import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import type { ChatImageAttachment } from "@heurel/contracts/chatAttachment";
import { parseLearnLook, snapLearnLookToAccessibility } from "@heurel/shared/learnLook";
import { Image } from "expo-image";
import { T, useGT } from "gt-react-native";
import { createContext, use, useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { assetImageSource } from "../lib/assetImageSource";
import { useAssetUrlState } from "../state/assets";
import { learnLookImageSize, type LearnLookLoadedSize } from "./learnLookImage";
import type { NativeMarkdownTextStyle } from "./SelectableMarkdownText.types";

/** The images a thread's messages carry, which `learn-look` pointers in that thread refer to. */
export interface LearnLookImages {
  readonly environmentId: EnvironmentId;
  readonly images: ReadonlyMap<string, ChatImageAttachment>;
}

/** Provided by the thread feed; markdown outside a thread renders pointers without a picture. */
export const LearnLookImagesContext = createContext<LearnLookImages | null>(null);

/**
 * A ```` ```learn-look ```` pointer: the screenshot with the target outlined, the menu path,
 * shortcut, and whether the box comes from the app's accessibility tree. Without the image it
 * keeps the words, which still say where to look.
 */
export function LearnLookCard(props: {
  readonly code: string;
  readonly textStyle: NativeMarkdownTextStyle;
}) {
  const gt = useGT();
  const context = use(LearnLookImagesContext);
  const look = parseLearnLook(props.code);
  const attachment = look === null ? null : (context?.images.get(look.attachmentId) ?? null);
  const resource =
    attachment === null
      ? null
      : {
          _tag: "attachment" as const,
          attachmentId: attachment.id,
          fileName: attachment.name,
          mimeType: attachment.mimeType,
          disposition: "inline" as const,
        };
  const urlState = useAssetUrlState(context?.environmentId ?? null, resource);
  const [loadedSize, setLoadedSize] = useState<LearnLookLoadedSize | null>(null);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const { textStyle } = props;
  const muted = { color: textStyle.mutedColor, fontFamily: textStyle.fontFamily };

  if (look === null) {
    return (
      <View style={[styles.card, { borderColor: textStyle.dividerColor }]}>
        <Text style={[styles.caption, muted]}>
          <T>This pointer could not be shown.</T>
        </Text>
      </View>
    );
  }

  const resolved = snapLearnLookToAccessibility(look, attachment?.source);
  const accessibility = attachment?.source?.accessibility;
  const url = urlState._tag === "Success" ? urlState.url : null;
  const imageSize = learnLookImageSize(
    url,
    loadedSize,
    accessibility?.format === "element-tree" ? accessibility.imageSize : null,
  );
  const unavailable =
    attachment === null ||
    context === null ||
    urlState._tag === "Failure" ||
    (url !== null && failedUrl === url);
  const [x0, y0, x1, y1] = resolved.box;
  const exact = resolved.precision === "exact";
  const trail = [...(look.path ?? []), look.label].join(" › ");

  return (
    <View
      testID="learn-look-card"
      style={[styles.card, { borderColor: textStyle.dividerColor }]}
      accessible
      accessibilityLabel={gt`Where to look: ${{ target: trail }}`}
    >
      <View style={styles.header}>
        <Text
          style={[
            styles.label,
            { color: textStyle.strongColor, fontFamily: textStyle.boldFontFamily },
          ]}
        >
          {trail}
        </Text>
        {look.shortcut !== undefined ? (
          <Text
            style={[
              styles.pill,
              {
                color: textStyle.codeColor,
                backgroundColor: textStyle.codeBackgroundColor,
                fontFamily: textStyle.monoFontFamily,
              },
            ]}
          >
            {look.shortcut}
          </Text>
        ) : null}
        <Text style={[styles.pill, muted, { borderColor: textStyle.dividerColor }, styles.badge]}>
          {exact
            ? gt({ context: "a highlighted box matches the app's own control bounds" })`Exact`
            : gt({ context: "a highlighted box is the tutor's estimate" })`Approximate`}
        </Text>
      </View>
      {unavailable ? (
        <Text style={[styles.caption, muted]}>
          <T>The screenshot for this pointer is not available.</T>
        </Text>
      ) : url !== null && context !== null && resource !== null ? (
        <View
          style={[
            styles.frame,
            { aspectRatio: imageSize === null ? 16 / 10 : imageSize.width / imageSize.height },
          ]}
        >
          <Image
            source={assetImageSource(context.environmentId, resource, url)}
            style={StyleSheet.absoluteFill}
            contentFit="fill"
            accessibilityLabel={gt`Screenshot with ${{ label: look.label }} outlined`}
            onLoad={(event) =>
              setLoadedSize({ url, width: event.source.width, height: event.source.height })
            }
            onError={() => setFailedUrl(url)}
          />
          <View
            pointerEvents="none"
            style={[
              styles.highlight,
              {
                borderColor: textStyle.linkColor,
                left: `${x0 * 100}%`,
                top: `${y0 * 100}%`,
                width: `${(x1 - x0) * 100}%`,
                height: `${(y1 - y0) * 100}%`,
              },
            ]}
          />
        </View>
      ) : (
        <View style={[styles.frame, { backgroundColor: textStyle.codeBackgroundColor }]} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    marginTop: 4,
    marginBottom: 12,
    gap: 8,
    padding: 8,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
  },
  header: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 },
  label: { flexShrink: 1, fontSize: 13 },
  pill: {
    fontSize: 11,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
    overflow: "hidden",
  },
  badge: { marginLeft: "auto", borderWidth: StyleSheet.hairlineWidth },
  caption: { fontSize: 12 },
  frame: { width: "100%", aspectRatio: 16 / 10, overflow: "hidden", borderRadius: 6 },
  highlight: { position: "absolute", borderWidth: 2, borderRadius: 2 },
});
