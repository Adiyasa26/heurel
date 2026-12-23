// The production icon, as GitHub shows the Heurel app, whatever this build's channel.
import appIconUrl from "../../../../assets/prod/heurel-black-web-apple-touch-180.png";

export function HeurelAppIcon(props: { readonly className?: string }) {
  return <img src={appIconUrl} alt="" className={props.className} />;
}
