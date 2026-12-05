import Image from "next/image";
import parcelForceIcon from "@/assets/icon.png";

export default function BotIcon({ label = "AI Bot" }: { label?: string }) {
  return <Image src={parcelForceIcon} alt={label} width={24} height={24} />;
}
