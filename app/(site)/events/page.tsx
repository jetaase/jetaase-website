import type { Metadata } from "next";
import Image from "next/image";
import Hero from "@/components/Hero";
import CultureBand from "@/components/CultureBand";
import Poster from "@/components/Poster";
import EventCard from "@/components/EventCard";
import NewsletterPrompt from "@/components/NewsletterPrompt";
import { readEvents, readPartnerEvents } from "@/lib/content";
import { eventDateText, formatEventDate, splitEvents, todayInEastern, upcomingPartners } from "@/lib/events";
import { EVENTS_EMAIL, INSTAGRAM_URL } from "@/lib/site";
import Button from "@/components/Button";
import CalloutBox from "@/components/CalloutBox";
import SectionHeading from "@/components/SectionHeading";
import styles from "./page.module.css";

export const metadata: Metadata = { title: "Events" };

// Re-render hourly so events move into "Looking back" without a deploy.
export const revalidate = 3600;

export default function EventsPage() {
  const today = todayInEastern(new Date());
  const { next, upcoming, past } = splitEvents(readEvents(), today);
  const partners = upcomingPartners(readPartnerEvents(), today);
  const hasPosters = partners.some((p) => p.poster);

  return (
    <>
      <Hero
        eyebrow="What's coming up"
        title="Events"
        subtitle="Picnics, meetups, welcome dinners, and info nights across the Southeast."
      />

      {/* NEXT UP */}
      <section className={styles.featured}>
        {next ? (
          <div className={styles.featuredGrid}>
            <div className={styles.featuredPoster}>
              <Poster event={next} priority />
              <span className={styles.featuredBadge}>NEXT UP</span>
            </div>
            <div className={styles.featuredBody}>
              <div className={styles.featuredDate}>
                {[eventDateText(next, "weekday"), next.time.toUpperCase()].filter(Boolean).join(" · ")}
              </div>
              <h2 className={styles.featuredTitle}>{next.title}</h2>
              {next.location && <div className={styles.featuredLocation}>{next.location}</div>}
              {next.summary && <p className={styles.featuredDesc}>{next.summary}</p>}
              <div className={styles.featuredActions}>
                {next.rsvpUrl && (
                  <Button href={next.rsvpUrl}>RSVP</Button>
                )}
                <Button href={`/events/${next.slug}`} variant="ghost">
                  Details →
                </Button>
              </div>
            </div>
          </div>
        ) : (
          <NewsletterPrompt empty />
        )}
      </section>

      {/* MORE UPCOMING */}
      {upcoming.length > 0 && (
        <section className={styles.upcoming}>
          <SectionHeading title="More upcoming" />
          <div className={styles.upcomingGrid}>
            {upcoming.map((e) => <EventCard key={e.id} event={e} />)}
          </div>
        </section>
      )}

      {/* ALSO HAPPENING — partner events */}
      {partners.length > 0 && (
        <section className={styles.partners}>
          <SectionHeading
            size="sm" title="Also happening"
            intro="Events from our friends at USJETAA, the consulate, and others."
          />
          <ul className={styles.partnerList}>
            {/* If any row has a poster, every row keeps the poster column so titles line up. */}
            {partners.map((p) => {
              const row = (
                <>
                  {p.poster ? (
                    <span className={styles.partnerPoster}>
                      <Image src={p.poster} alt={`Poster for ${p.title}`} fill sizes="64px" className={styles.partnerPosterImg} />
                    </span>
                  ) : (
                    hasPosters && <span className={styles.partnerNoPoster} aria-hidden="true" />
                  )}
                  <span className={styles.partnerDate}>{formatEventDate(p.date, "day")}</span>
                  <span className={styles.partnerMain}>
                    <span className={styles.partnerTitle}>{p.title}</span>
                    <span className={styles.partnerMeta}>
                      {[p.time, p.location].filter(Boolean).join(" · ")}
                    </span>
                    {p.summary && <span className={styles.partnerSummary}>{p.summary}</span>}
                  </span>
                  <span className={styles.hostTag}>{p.host}</span>
                </>
              );
              const rowClass = `${styles.partnerRow} ${hasPosters ? styles.withPoster : ""}`;
              return (
                <li key={p.id}>
                  {p.link ? (
                    <a href={p.link} target="_blank" rel="noopener noreferrer" className={rowClass}>{row}</a>
                  ) : (
                    <div className={rowClass}>{row}</div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* NEWSLETTER */}
      {next && (
        <section className={styles.newsletter}>
          <NewsletterPrompt />
        </section>
      )}

      {/* LOOKING BACK */}
      {past.length > 0 && (
        <section className={styles.lookingBackSection}>
          <div className={styles.lookingBackInner}>
            <SectionHeading
              eyebrow="Looking back" title="A few recent get-togethers"
              link={{ href: INSTAGRAM_URL, label: "See more on Instagram →" }}
            />
            <div className={styles.pastGrid}>
              {past.slice(0, 6).map((e) => <EventCard key={e.id} event={e} size="small" />)}
            </div>
          </div>
        </section>
      )}

      <CultureBand />

      <CalloutBox
        variant="dashed"
        title="Have an event idea?"
        text="Reunions, language tables, hikes — if you'd like to host or suggest something in your area, we'll help make it happen."
        action={<Button href={`mailto:${EVENTS_EMAIL}`}>Suggest an event →</Button>}
      />
    </>
  );
}
