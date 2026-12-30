import icon from "./icon.svg";
import "./Logo.css";

/** The icon of the app, for next to its name or in place of that. */
export function Logo({ size }: { size: number }) {
  return <img className="logo" src={icon} width={size} height={size} alt="" draggable={false} />;
}
