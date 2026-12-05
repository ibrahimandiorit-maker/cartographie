import type CameraControlsImpl from "camera-controls";

export type NavAction =
  | "avancer" | "reculer" | "gauche" | "droite"
  | "zoom+" | "zoom-"
  | "tourner-g" | "tourner-d"
  | "incliner+" | "incliner-"
  | "nord";

const DEG = Math.PI / 180;

/**
 * Déplace la caméra. `fin` = petit pas (touche maintenue, répétée) ; sinon grand pas (bouton).
 * Les distances sont proportionnelles au zoom : on avance de la même façon vue de loin ou de près.
 */
export function naviguer(c: CameraControlsImpl | null, action: NavAction, fin = false) {
  if (!c) return;
  const d = c.distance;
  const pas = d * (fin ? 0.05 : 0.2);
  const angle = (fin ? 4 : 20) * DEG;
  switch (action) {
    case "avancer": c.forward(pas, true); break;
    case "reculer": c.forward(-pas, true); break;
    case "gauche": c.truck(-pas, 0, true); break;
    case "droite": c.truck(pas, 0, true); break;
    case "zoom+": c.dolly(d * (fin ? 0.08 : 0.3), true); break;
    case "zoom-": c.dolly(-d * (fin ? 0.08 : 0.45), true); break;
    case "tourner-g": c.rotate(angle, 0, true); break;
    case "tourner-d": c.rotate(-angle, 0, true); break;
    // polarAngle : 0 = vue de dessus. « Incliner + » = regarder plus à l'horizontale.
    case "incliner+": c.rotate(0, angle / 2, true); break;
    case "incliner-": c.rotate(0, -angle / 2, true); break;
    case "nord": c.rotateAzimuthTo(0, true); break;
  }
}

/** Touches physiques (event.code) : marchent pareil en AZERTY et en QWERTY. */
export function actionClavier(e: KeyboardEvent): NavAction | null {
  const shift = e.shiftKey;
  // Zoom : on lit le caractère tapé, la position de + et - varie selon les claviers.
  if (e.key === "+" || e.key === "=") return "zoom+";
  if (e.key === "-" || e.key === "_") return "zoom-";
  switch (e.code) {
    case "ArrowUp": return shift ? "incliner-" : "avancer";
    case "ArrowDown": return shift ? "incliner+" : "reculer";
    case "ArrowLeft": return shift ? "tourner-g" : "gauche";
    case "ArrowRight": return shift ? "tourner-d" : "droite";
    case "KeyW": return "avancer";   // Z en AZERTY
    case "KeyS": return "reculer";
    case "KeyA": return "gauche";    // Q en AZERTY
    case "KeyD": return "droite";
    case "KeyQ": return "tourner-g"; // A en AZERTY
    case "KeyE": return "tourner-d";
    case "KeyR": return "incliner-";
    case "KeyF": return "incliner+";
    case "PageUp": return "zoom+";
    case "PageDown": return "zoom-";
    case "KeyN": return "nord";
  }
  return null;
}
