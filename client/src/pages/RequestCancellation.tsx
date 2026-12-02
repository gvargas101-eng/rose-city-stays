import { useRef, useState } from "react";
import { Link } from "wouter";
import { trpc } from "@/lib/trpc";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { properties } from "@/lib/properties";
import { FUTURE_DIRECT_CANCELLATION_POLICY_TEXT } from "@shared/cancellationPolicy";

type ReservationMatch = { id: number; propertyId: string; checkIn: number; checkOut: number };
type LookupMatches = { reservations: ReservationMatch[]; hasMore: boolean };

function propertyName(propertyId: string) {
  const property = properties.find(item => item.id === propertyId || item.slug === propertyId);
  return property?.shortName ?? property?.name ?? "Rose City Stays reservation";
}

function stayDate(value: number) {
  return new Date(value).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });
}

export default function RequestCancellation() {
  const [requestKey] = useState(() => crypto.randomUUID());
  const [email, setEmail] = useState("");
  const [matches, setMatches] = useState<LookupMatches | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [emailOnly, setEmailOnly] = useState(false);
  const [lookupFailed, setLookupFailed] = useState(false);
  const [phone, setPhone] = useState("");
  const [reason, setReason] = useState("");
  const [acknowledged, setAcknowledged] = useState(false);
  const attempt = useRef(0);
  const lookup = trpc.cancellations.lookup.useMutation();
  const submit = trpc.cancellations.submit.useMutation();
  const selected = matches?.reservations.find(item => item.id === selectedId);
  const canRequest = Boolean(selected || emailOnly);

  function changeEmail(value: string) {
    attempt.current++;
    setEmail(value);
    setMatches(null);
    setSelectedId(null);
    setEmailOnly(false);
    setLookupFailed(false);
    setAcknowledged(false);
    lookup.reset();
    submit.reset();
  }

  function handleLookup(event: React.FormEvent) {
    event.preventDefault();
    if (lookup.isPending || submit.isPending) return;
    const currentAttempt = ++attempt.current;
    setMatches(null);
    setSelectedId(null);
    setEmailOnly(false);
    setLookupFailed(false);
    setAcknowledged(false);
    lookup.mutate({ bookingEmail: email.trim().toLowerCase() }, {
      onSuccess: data => {
        if (attempt.current !== currentAttempt) return;
        setMatches(data);
        if (data.reservations.length === 1) setSelectedId(data.reservations[0].id);
        if (!data.reservations.length) setEmailOnly(true);
      },
      onError: () => {
        if (attempt.current === currentAttempt) setLookupFailed(true);
      },
    });
  }

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!canRequest || !acknowledged || submit.isPending || submit.isSuccess) return;
    submit.mutate({
      requestKey,
      reservationReference: selected ? `Website booking #${selected.id}` : undefined,
      bookingEmail: email.trim().toLowerCase(),
      phone: phone.trim() || undefined,
      reason: reason.trim(),
      acknowledged: true,
    });
  }

  return <div className="min-h-screen bg-background text-foreground flex flex-col">
    <Navbar />
    <main className="flex-1 pt-28 pb-16 px-4">
      <div className="max-w-5xl mx-auto">
        <Link href="/my-bookings" className="text-sm text-primary hover:underline">← My Bookings</Link>
        <div className="mt-7 mb-9">
          <p className="text-xs uppercase tracking-[0.2em] text-primary mb-3">Reservation support</p>
          <h1 className="text-4xl font-light" style={{ fontFamily: "var(--font-display)" }}>Request cancellation</h1>
          <p className="mt-3 text-muted-foreground max-w-2xl">Find your stay using the email you booked with—no booking reference needed. Your reservation stays active until the host confirms cancellation.</p>
        </div>
        <div className="grid lg:grid-cols-[1.2fr_1fr] gap-8 items-start">
          <section className="border border-border rounded-xl p-6 sm:p-8">
            {submit.isSuccess ? <div role="status" aria-live="polite">
              <h2 className="text-xl font-semibold mb-3">Request received for owner review</h2>
              <p className="text-sm leading-relaxed text-muted-foreground">{submit.data.message}</p>
              <p className="text-sm mt-4">The host will verify your request using the original reservation contact information and confirm the next steps.</p>
              <Link href="/" className="inline-block mt-6 text-primary hover:underline">Return to Rose City Stays</Link>
            </div> : <div className="space-y-6">
              <form onSubmit={handleLookup} className="space-y-4">
                <div>
                  <Label htmlFor="cancellation-email">Email used for the booking</Label>
                  <Input id="cancellation-email" type="email" autoComplete="email" value={email} onChange={event => changeEmail(event.target.value)} maxLength={320} required disabled={submit.isPending} className="mt-2" placeholder="you@example.com" />
                  <p className="text-xs text-muted-foreground mt-2">We’ll look for current and upcoming stays booked directly with Rose City Stays.</p>
                </div>
                <Button type="submit" disabled={!email.trim() || lookup.isPending || submit.isPending} className="w-full">{lookup.isPending ? "Finding your reservations…" : "Find my reservation"}</Button>
              </form>

              {lookupFailed && <div role="alert" className="rounded-lg border border-border bg-muted/40 p-4 space-y-3">
                <p className="text-sm">We couldn’t look up your stay right now. Try “Find my reservation” again, or send an email-only request so the host can help locate it.</p>
                <Button type="button" variant="outline" className="w-full h-auto whitespace-normal" onClick={() => setEmailOnly(true)}>Continue with an email-only request</Button>
              </div>}

              {matches && <div aria-live="polite">
                {matches.reservations.length ? <fieldset className="space-y-3" disabled={submit.isPending}>
                  <legend className="font-semibold mb-3">{matches.reservations.length === 1 ? "Your stay" : "Choose the stay you want to cancel"}</legend>
                  {matches.reservations.map(reservation => <label key={reservation.id} className={`flex gap-3 rounded-lg border p-4 cursor-pointer ${selectedId === reservation.id && !emailOnly ? "border-primary bg-primary/5" : "border-border"}`}>
                    <input type="radio" name="cancellation-stay" value={reservation.id} checked={selectedId === reservation.id && !emailOnly} onChange={() => { setSelectedId(reservation.id); setEmailOnly(false); setAcknowledged(false); }} className="mt-1 accent-primary shrink-0" />
                    <span className="min-w-0"><span className="block font-medium break-words">{propertyName(reservation.propertyId)}</span><span className="block text-sm text-muted-foreground mt-1">{stayDate(reservation.checkIn)} – {stayDate(reservation.checkOut)}</span></span>
                  </label>)}
                  {matches.hasMore && <p className="text-xs text-muted-foreground">Showing up to 20 stays. If yours isn’t listed, send an email-only request below.</p>}
                  <Button type="button" variant="ghost" className="h-auto whitespace-normal text-sm underline" onClick={() => { setSelectedId(null); setEmailOnly(true); setAcknowledged(false); }}>My stay isn’t listed—ask the host to find it</Button>
                </fieldset> : <div className="rounded-lg bg-muted/40 border border-border p-4">
                  <h2 className="font-semibold">Can’t find your stay?</h2>
                  <p className="text-sm text-muted-foreground mt-2">No current or upcoming direct website reservations were found with that email. Check the spelling, or send a request below and the host will help locate your reservation. No reference is needed.</p>
                </div>}
              </div>}

              {canRequest && <form onSubmit={handleSubmit} className="space-y-5 border-t border-border pt-6">
                <h2 className="font-semibold">{emailOnly ? "Ask the host to locate your stay" : "Send your cancellation request"}</h2>
                {selected && !emailOnly && <p className="text-sm text-muted-foreground">Your selected stay is included automatically. You don’t need to enter a reference.</p>}
                <div><Label htmlFor="cancellation-phone">Phone number (optional)</Label><Input id="cancellation-phone" type="tel" autoComplete="tel" value={phone} onChange={event => setPhone(event.target.value)} maxLength={32} disabled={submit.isPending} className="mt-2" /></div>
                <div><Label htmlFor="cancellation-reason">Reason for the request{emailOnly ? " / stay details" : ""}</Label><Textarea id="cancellation-reason" value={reason} onChange={event => setReason(event.target.value)} maxLength={2000} required disabled={submit.isPending} rows={4} className="mt-2" placeholder={emailOnly ? "Tell us why you need to cancel. If you know your property or dates, include them here." : "Tell us why you need to cancel."} /></div>
                <label className="flex gap-3 text-sm leading-relaxed"><input type="checkbox" className="mt-1 accent-primary shrink-0" checked={acknowledged} onChange={event => setAcknowledged(event.target.checked)} required disabled={submit.isPending} /><span>I understand this is only a request for owner review. My reservation remains active until the host confirms cancellation. No refund or deposit release happens automatically, and any refund is governed by the policy agreed to when I booked.</span></label>
                {submit.isError && <p role="alert" className="text-sm text-red-700">{submit.error.message}</p>}
                <Button type="submit" disabled={!acknowledged || !reason.trim() || submit.isPending} className="w-full">{submit.isPending ? "Sending request…" : "Send cancellation request"}</Button>
              </form>}
              <p className="text-xs text-muted-foreground">An email lookup is not identity verification. The host verifies every request before making changes. For urgent requests, call <a href="tel:+19037144305" className="text-primary underline">(903) 714-4305</a>.</p>
            </div>}
          </section>
          <aside className="space-y-6">
            <section className="rounded-xl bg-muted/50 border border-border p-6"><h2 className="font-semibold mb-3">Direct-booking cancellation policy</h2><p className="text-sm text-muted-foreground leading-relaxed">{FUTURE_DIRECT_CANCELLATION_POLICY_TEXT}</p><p className="text-sm mt-4 leading-relaxed">This is the policy for new direct bookings. For existing reservations, the policy agreed to at booking governs; the host reviews historical terms and the payment record. This page is not a refund estimate.</p><Link href="/terms" className="inline-block mt-4 text-sm text-primary underline">Read Terms &amp; Conditions</Link></section>
            <section className="rounded-xl border border-border p-6"><h2 className="font-semibold mb-3">Booked through another platform?</h2><p className="text-sm text-muted-foreground leading-relaxed">For Airbnb, Vrbo, Booking.com, or another booking platform, request cancellation through the original platform. Its booked policy and payment handling apply. This website cannot cancel those bookings for you.</p></section>
          </aside>
        </div>
      </div>
    </main>
    <Footer />
  </div>;
}
