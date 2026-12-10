import Image from "next/image";
import { dateParts, type JetaaseEvent } from "@/lib/events";
import styles from "./Poster.module.css";

// Posters are square or portrait flyers: always shown whole in a 4:5 frame.
export default function Poster({
  event, className, priority,
}: {
  event: Pick<JetaaseEvent, "poster" | "title" | "date"> & { dateLabel?: string };
  className?: string;
  priority?: boolean; // above the fold: don't lazy-load
}) {
  // With no date set yet, the blank poster reads "DATE / TBA".
  const { month, day } = event.dateLabel?.trim() ? { month: "DATE", day: "TBA" } : dateParts(event.date);
  return (
    <div className={`${styles.frame} ${className ?? ""}`}>
      {event.poster ? (
        <Image
          src={event.poster} alt={`Poster for ${event.title}`} className={styles.img}
          fill preload={priority} sizes="(max-width: 768px) 100vw, 460px"
        />
      ) : (
        <div className={styles.blank} aria-hidden="true">
          <span className={styles.month}>{month}</span>
          <span className={styles.day}>{day}</span>
        </div>
      )}
    </div>
  );
}
