import type { ColorValue } from "react-native";
import Svg, { Path } from "react-native-svg";
import { withUniwind } from "uniwind";

const ThemedPath = withUniwind(Path);

export function HeurelWordmark(props: {
  readonly height: number;
  readonly color?: ColorValue;
  readonly colorClassName?: string;
}) {
  const aspectRatio = 39.234 / 56.96;
  return (
    <Svg
      accessibilityLabel="Heurel"
      height={props.height}
      width={props.height * aspectRatio}
      viewBox="43.111 37 39.234 56.96"
    >
      <ThemedPath
        d="M43.111 93.96L43.111 37L56.189 37L56.189 55.435L69.267 55.435L69.267 37L82.345 37L82.345 93.96C82.345 93.96 55.436 88.889 67.436 79.511C67.436 79.511 69.205 78.203 69.267 76.316L69.267 69.774L69.264 69.774C69.266 69.707 69.267 69.64 69.267 69.573C69.267 65.964 66.337 63.034 62.728 63.034C59.119 63.034 56.189 65.964 56.189 69.573C56.189 69.64 56.19 69.707 56.192 69.774L56.189 69.774L56.189 76.112L64.63 76.112C64.63 76.112 45.384 77.182 43.111 93.96Z"
        color={props.color}
        colorClassName={props.colorClassName}
        fill="currentColor"
      />
    </Svg>
  );
}
