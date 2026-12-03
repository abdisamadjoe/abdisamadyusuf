"use client"

import {
  motion,
  useMotionTemplate,
  useMotionValue,
  useReducedMotion,
  useSpring,
  useTime,
  useTransform,
  useVelocity,
} from "motion/react"
import { useEffect, useRef, useState } from "react"

import { cn } from "@/lib/utils"

/** Pointer follow: soft and a little heavy, with a gentle overshoot on release. */
const FOLLOW = { stiffness: 110, damping: 13, mass: 0.9 }
/** Colour and glow: slower and fully damped, so the bloom eases in. */
const BLOOM = { stiffness: 70, damping: 20, mass: 1 }
/** Ring orientation: lags behind the pointer like a light source swinging round. */
const SWING = { stiffness: 60, damping: 16, mass: 1 }

/** How far the portrait senses the pointer, in radii from its centre. */
const REACH = 2.6
/** How much colour shows when the pointer is near but not on the portrait. */
const NEAR_COLOUR = 0.35
const MAX_TILT_DEG = 10
const MAX_PULL_PX = 10
const MAX_SPIN_DEG = 4

const RING_STOPS =
  "var(--color-sky-400), var(--color-violet-500), var(--color-amber-300), var(--color-emerald-400), var(--color-sky-400)"

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value))

/**
 * Muted, low-saturation portrait that senses the pointer. As the cursor approaches,
 * the portrait leans in and colour starts to seep back; on hover it blooms
 * into full colour with a glow ring that turns to face the cursor. Movement
 * is spring-driven, and fast swipes add a little spin. On touch, a tap
 * toggles the colour.
 */
export function AvatarPortrait({
  src,
  alt,
  className,
}: {
  src: string
  alt: string
  className?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  const reduceMotion = useReducedMotion()
  const [pinned, setPinned] = useState(false)

  // Pointer offset from the centre, in radii (1 = on the edge).
  const px = useMotionValue(0)
  const py = useMotionValue(0)
  // 0 when the pointer is out of reach, 1 when it is on the portrait.
  const near = useMotionValue(0)
  // Target colour amount: 0 = muted, 1 = full colour.
  const colour = useMotionValue(0)
  // Unwrapped pointer angle around the centre, clockwise from the top.
  const angle = useMotionValue(0)

  const sx = useSpring(px, FOLLOW)
  const sy = useSpring(py, FOLLOW)
  const sNear = useSpring(near, FOLLOW)
  const sColour = useSpring(colour, BLOOM)
  const sAngle = useSpring(angle, SWING)

  // Lean towards the pointer, fading out with distance.
  const x = useTransform(() => sx.get() * sNear.get() * MAX_PULL_PX)
  const y = useTransform(() => sy.get() * sNear.get() * MAX_PULL_PX)
  const rotateY = useTransform(
    () => clamp(sx.get(), -1, 1) * sNear.get() * MAX_TILT_DEG
  )
  const rotateX = useTransform(
    () => -clamp(sy.get(), -1, 1) * sNear.get() * MAX_TILT_DEG
  )

  // Quick horizontal swipes give the portrait a small, springy spin.
  const vx = useVelocity(sx)
  const spin = useSpring(
    useTransform(vx, [-12, 12], [-MAX_SPIN_DEG, MAX_SPIN_DEG], { clamp: true }),
    FOLLOW
  )

  // Muted at rest (low saturation, face kept bright), warming into full colour.
  const saturation = useTransform(sColour, [0, 1], [0.3, 1.08])
  const brightness = useTransform(sColour, [0, 1], [1.02, 1.05])
  const filter = useMotionTemplate`saturate(${saturation}) brightness(${brightness})`

  // Halo lit by the photo's own colours.
  const haloOpacity = useTransform(sColour, [0, 1], [0, 0.8])
  const haloScale = useTransform(sColour, [0, 1], [0.85, 1.3])

  // Ring faces the pointer, with a slow drift so it never sits dead still.
  const time = useTime()
  const ringAngle = useTransform(
    () => sAngle.get() + (reduceMotion ? 0 : time.get() * 0.012)
  )
  const ringGradient = useMotionTemplate`conic-gradient(from ${ringAngle}deg, ${RING_STOPS})`
  const ringOpacity = useTransform(sColour, [0, 0.35, 1], [0, 0.35, 1])
  const ringScale = useTransform(sColour, [0, 1], [0.9, 1])

  // Spotlight follows the pointer across the face.
  const lightX = useTransform(() => 50 + clamp(sx.get(), -1, 1) * 50)
  const lightY = useTransform(() => 50 + clamp(sy.get(), -1, 1) * 50)
  const spotlight = useMotionTemplate`radial-gradient(circle at ${lightX}% ${lightY}%, color-mix(in oklab, var(--color-white) 45%, transparent), transparent 55%)`
  const spotlightOpacity = useTransform(sColour, [0.4, 1], [0, 1])

  useEffect(() => {
    if (pinned) colour.set(1)
  }, [pinned, colour])

  useEffect(() => {
    let lastRaw: number | null = null
    let unwrapped = 0

    function rest() {
      near.set(0)
      px.set(0)
      py.set(0)
      if (!pinned) colour.set(0)
    }

    function handleMove(event: PointerEvent) {
      if (event.pointerType === "touch") return
      const el = ref.current
      if (!el) return

      const rect = el.getBoundingClientRect()
      const radius = rect.width / 2
      const dx = (event.clientX - (rect.left + radius)) / radius
      const dy = (event.clientY - (rect.top + radius)) / radius
      const distance = Math.hypot(dx, dy)

      if (distance > REACH) {
        rest()
        return
      }

      const inside = distance <= 1
      // 1 on the portrait, easing to 0 at the edge of its reach.
      const proximity = inside ? 1 : 1 - (distance - 1) / (REACH - 1)
      const eased = proximity * proximity * (3 - 2 * proximity)

      if (!pinned) colour.set(inside ? 1 : eased * NEAR_COLOUR)

      // Keep the angle continuous so the ring never spins the long way round.
      const raw = (Math.atan2(dx, -dy) * 180) / Math.PI
      if (lastRaw !== null) {
        let delta = raw - lastRaw
        if (delta > 180) delta -= 360
        if (delta < -180) delta += 360
        unwrapped += delta
      } else {
        unwrapped = raw
      }
      lastRaw = raw
      // The conic gradient starts at its first stop; offset so the brightest
      // stretch (violet into amber) faces the pointer.
      angle.set(unwrapped - 135)

      if (reduceMotion) return
      near.set(eased)
      px.set(clamp(dx, -1.5, 1.5))
      py.set(clamp(dy, -1.5, 1.5))
    }

    window.addEventListener("pointermove", handleMove, { passive: true })
    document.documentElement.addEventListener("pointerleave", rest)
    window.addEventListener("blur", rest)
    return () => {
      window.removeEventListener("pointermove", handleMove)
      document.documentElement.removeEventListener("pointerleave", rest)
      window.removeEventListener("blur", rest)
    }
  }, [reduceMotion, pinned, near, px, py, colour, angle])

  return (
    // Breathing: a barely-there idle pulse so it feels alive at rest.
    <motion.div
      className={cn(
        "relative size-30 min-[24rem]:size-32 sm:size-40",
        className
      )}
      animate={reduceMotion ? undefined : { scale: [1, 1.012, 1] }}
      transition={{ duration: 5.5, ease: "easeInOut", repeat: Infinity }}
    >
      <motion.div
        ref={ref}
        className="relative size-full cursor-pointer [perspective:700px]"
        whileTap={{ scale: 0.96 }}
        transition={{ type: "spring", stiffness: 400, damping: 18 }}
        onTap={(event) => {
          if (event instanceof PointerEvent && event.pointerType === "touch") {
            setPinned((value) => {
              if (value) colour.set(0)
              return !value
            })
          }
        }}
      >
        <motion.div className="relative size-full" style={{ x, y }}>
          {/* Ambient halo: a blurred copy of the photo, so the glow takes its colours */}
          <motion.img
            src={src}
            alt=""
            aria-hidden
            className="pointer-events-none absolute inset-0 size-full rounded-full object-cover blur-2xl saturate-150 select-none"
            style={{ opacity: haloOpacity, scale: haloScale }}
          />

          {/* Glow ring, turned to face the pointer */}
          <motion.div
            aria-hidden
            className="pointer-events-none absolute -inset-2 rounded-full"
            style={{ opacity: ringOpacity, scale: ringScale }}
          >
            <motion.div
              className="absolute -inset-2 rounded-full opacity-70 blur-xl"
              style={{ backgroundImage: ringGradient }}
            />
            <motion.div
              className="absolute inset-0 rounded-full blur-[2px]"
              style={{ backgroundImage: ringGradient }}
            />
          </motion.div>

          {/* Portrait */}
          <motion.div
            className="relative size-full overflow-hidden rounded-full [transform-style:preserve-3d]"
            style={{ rotateX, rotateY, rotateZ: spin }}
          >
            <motion.img
              src={src}
              alt={alt}
              fetchPriority="high"
              draggable={false}
              className="size-full rounded-full object-cover select-none"
              style={{ filter }}
            />

            {/* Spotlight that follows the pointer */}
            <motion.div
              aria-hidden
              className="pointer-events-none absolute inset-0 rounded-full mix-blend-soft-light"
              style={{ backgroundImage: spotlight, opacity: spotlightOpacity }}
            />

            <div
              aria-hidden
              className="pointer-events-none absolute inset-0 rounded-full inset-ring-1 inset-ring-foreground/10"
            />
          </motion.div>
        </motion.div>
      </motion.div>
    </motion.div>
  )
}
