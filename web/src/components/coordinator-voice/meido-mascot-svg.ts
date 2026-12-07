/**
 * Layered service maid used as the floating Coordinator mascot. Copied from the Meido site
 * mascot (meido-site/src/components/meido-mascot-character.svg). Every id, class, and url()
 * reference carries the `mc-coord-` prefix so two copies of the artwork on one page never share
 * gradients, clip paths, or filters. Layer ids are the contract with CoordinatorMascot.
 */
export const MASCOT_ID_PREFIX = "mc-coord-"

export const MASCOT_SVG = `<svg id="mc-coord-character-svg" viewBox="0 0 800 1000" class="mc-coord-svg-root" xmlns="http://www.w3.org/2000/svg">
<defs>
  <!-- Soft Studio Drop Shadows -->
  <filter id="mc-coord-drop-soft" x="-15%" y="-15%" width="130%" height="135%">
    <feDropShadow dx="0" dy="8" stdDeviation="7" flood-color="#090a14" flood-opacity="0.48"/>
  </filter>
  <filter id="mc-coord-chin-shadow" x="-10%" y="-10%" width="120%" height="130%">
    <feDropShadow dx="0" dy="6" stdDeviation="4" flood-color="#7c4740" flood-opacity="0.38"/>
  </filter>
  <filter id="mc-coord-bang-shadow" x="-10%" y="-10%" width="120%" height="125%">
    <feDropShadow dx="0" dy="5" stdDeviation="3.5" flood-color="#6b4545" flood-opacity="0.32"/>
  </filter>
  <filter id="mc-coord-hand-shadow" x="-15%" y="-15%" width="130%" height="135%">
    <feDropShadow dx="0" dy="7" stdDeviation="6" flood-color="#472424" flood-opacity="0.35"/>
  </filter>
  <filter id="mc-coord-glow-blur" x="-30%" y="-30%" width="160%" height="160%">
    <feGaussianBlur stdDeviation="16"/>
  </filter>

  <!-- HAIR GRADIENTS (Silver / Periwinkle / Soft Blue) -->
  <linearGradient id="mc-coord-hair-back-grad" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0%" stop-color="#c3cee8"/>
    <stop offset="55%" stop-color="#94a3c9"/>
    <stop offset="100%" stop-color="#617096"/>
  </linearGradient>

  <linearGradient id="mc-coord-hair-main-grad" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0%" stop-color="#f2f6ff"/>
    <stop offset="28%" stop-color="#dce4f7"/>
    <stop offset="72%" stop-color="#b4c2e4"/>
    <stop offset="100%" stop-color="#8b9bc2"/>
  </linearGradient>

  <linearGradient id="mc-coord-hair-bangs-grad" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0%" stop-color="#f6f8ff"/>
    <stop offset="35%" stop-color="#e1e8fa"/>
    <stop offset="80%" stop-color="#bac8e8"/>
    <stop offset="100%" stop-color="#95a5cc"/>
  </linearGradient>

  <linearGradient id="mc-coord-hair-shadow-strand" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0%" stop-color="#b5c3e3"/>
    <stop offset="100%" stop-color="#7888b0"/>
  </linearGradient>

  <!-- SKIN & BLUSH GRADIENTS -->
  <linearGradient id="mc-coord-face-skin-grad" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0%" stop-color="#fff4ec"/>
    <stop offset="55%" stop-color="#ffeadb"/>
    <stop offset="90%" stop-color="#fddac6"/>
    <stop offset="100%" stop-color="#f5c2ac"/>
  </linearGradient>

  <linearGradient id="mc-coord-neck-skin-grad" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0%" stop-color="#d99b88"/>
    <stop offset="45%" stop-color="#f0beaa"/>
    <stop offset="100%" stop-color="#fbd7c5"/>
  </linearGradient>

  <radialGradient id="mc-coord-chest-skin-grad" cx="50%" cy="35%" r="65%">
    <stop offset="0%" stop-color="#fff2e8"/>
    <stop offset="60%" stop-color="#fde0ce"/>
    <stop offset="100%" stop-color="#eab29d"/>
  </radialGradient>

  <linearGradient id="mc-coord-hand-skin-grad" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0%" stop-color="#fff2e6"/>
    <stop offset="65%" stop-color="#fde1cf"/>
    <stop offset="100%" stop-color="#eeb8a2"/>
  </linearGradient>

  <radialGradient id="mc-coord-cheek-blush" cx="50%" cy="50%" r="50%">
    <stop offset="0%" stop-color="#ff7e79" stop-opacity="0.48"/>
    <stop offset="55%" stop-color="#ff948f" stop-opacity="0.22"/>
    <stop offset="100%" stop-color="#ff948f" stop-opacity="0"/>
  </radialGradient>

  <!-- EYE / IRIS GRADIENTS (Warm Golden Amber) -->
  <linearGradient id="mc-coord-sclera-grad" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0%" stop-color="#d4d0dc"/>
    <stop offset="28%" stop-color="#ffffff"/>
    <stop offset="100%" stop-color="#fff9fb"/>
  </linearGradient>

  <linearGradient id="mc-coord-iris-amber-grad" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0%" stop-color="#2c140e"/>
    <stop offset="28%" stop-color="#5d2b18"/>
    <stop offset="58%" stop-color="#a85c24"/>
    <stop offset="82%" stop-color="#e39d34"/>
    <stop offset="100%" stop-color="#ffe066"/>
  </linearGradient>

  <radialGradient id="mc-coord-iris-lower-glow" cx="50%" cy="80%" r="50%">
    <stop offset="0%" stop-color="#fff394" stop-opacity="0.95"/>
    <stop offset="50%" stop-color="#f3a833" stop-opacity="0.5"/>
    <stop offset="100%" stop-color="#874318" stop-opacity="0"/>
  </radialGradient>

  <!-- LACE BONNET & BOW GRADIENTS -->
  <linearGradient id="mc-coord-lace-cream-grad" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0%" stop-color="#f7f2e7"/>
    <stop offset="55%" stop-color="#efe8d8"/>
    <stop offset="100%" stop-color="#dfd5c0"/>
  </linearGradient>

  <linearGradient id="mc-coord-bow-crimson-grad" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0%" stop-color="#df5373"/>
    <stop offset="50%" stop-color="#c83e5d"/>
    <stop offset="100%" stop-color="#9e2a45"/>
  </linearGradient>

  <linearGradient id="mc-coord-bow-back-grad" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0%" stop-color="#a82e49"/>
    <stop offset="100%" stop-color="#7c1c33"/>
  </linearGradient>

  <linearGradient id="mc-coord-gold-brooch-grad" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0%" stop-color="#fff3b8"/>
    <stop offset="30%" stop-color="#e6bd53"/>
    <stop offset="70%" stop-color="#9f721c"/>
    <stop offset="100%" stop-color="#f7d774"/>
  </linearGradient>

  <radialGradient id="mc-coord-ruby-gem-grad" cx="35%" cy="30%" r="70%">
    <stop offset="0%" stop-color="#d94b66"/>
    <stop offset="45%" stop-color="#911d36"/>
    <stop offset="100%" stop-color="#4a0918"/>
  </radialGradient>

  <!-- MAID OUTFIT GRADIENTS -->
  <linearGradient id="mc-coord-dress-black-grad" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0%" stop-color="#353642"/>
    <stop offset="45%" stop-color="#23242d"/>
    <stop offset="100%" stop-color="#14151b"/>
  </linearGradient>

  <linearGradient id="mc-coord-white-frill-grad" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0%" stop-color="#ffffff"/>
    <stop offset="65%" stop-color="#f0f4fc"/>
    <stop offset="100%" stop-color="#ced7ec"/>
  </linearGradient>

  <linearGradient id="mc-coord-apron-fold-grad" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0%" stop-color="#dce4f5" stop-opacity="0.8"/>
    <stop offset="100%" stop-color="#b8c4e0" stop-opacity="0.1"/>
  </linearGradient>

  <!-- EYE CLIP PATHS (Keeps Irises strictly inside Sclera) -->
  <clipPath id="mc-coord-left-eye-clip">
    <path d="M 259 428 C 276 402, 330 403, 353 426 C 344 452, 314 456, 283 453 C 269 450, 262 440, 259 428 Z"/>
  </clipPath>
  <clipPath id="mc-coord-right-eye-clip">
    <path d="M 541 428 C 524 402, 470 403, 447 426 C 456 452, 486 456, 517 453 C 531 450, 538 440, 541 428 Z"/>
  </clipPath>
</defs>

<!-- ========================================================================= -->
<!-- LAYER 1:LACE HEADDRESS / BONNET (Deep Back Parallax)                      -->
<!-- ========================================================================= -->
<g id="mc-coord-layer-headdress" filter="url(#mc-coord-drop-soft)">
  <!-- Outer Scalloped Cream Lace Halo generated faithfully around head -->
  <path id="mc-coord-headdress-scallop-path" fill="url(#mc-coord-lace-cream-grad)" stroke="#2b2323" stroke-width="2.5" stroke-linejoin="round"
        d="M 196 453
           C 155 462, 138 430, 165 402
           C 122 394, 118 352, 152 332
           C 110 315, 116 268, 154 256
           C 118 232, 132 185, 174 182
           C 152 148, 175 106, 218 118
           C 210 78, 245 48, 284 72
           C 292 34, 332 16, 362 46
           C 382 10, 418 10, 438 46
           C 468 16, 508 34, 516 72
           C 555 48, 590 78, 582 118
           C 625 106, 648 148, 626 182
           C 668 185, 682 232, 646 256
           C 684 268, 690 315, 648 332
           C 682 352, 678 394, 635 402
           C 662 430, 645 462, 604 453
           C 574 456, 566 420, 578 380
           C 595 245, 520 120, 400 120
           C 280 120, 205 245, 222 380
           C 234 420, 226 456, 196 453 Z"/>

  <!-- Inner Soft Shadow Rim along the bonnet curve -->
  <path d="M 212 438 C 185 280, 260 112, 400 112 C 540 112, 615 280, 588 438"
        fill="none" stroke="#d5c8b0" stroke-width="4" stroke-linecap="round" opacity="0.7"/>

  <!-- Decorative Eyelet Markings inside each Scallop (15 radial clusters) -->
  <g fill="#2c221e" opacity="0.88">
    <!-- Left bottom lobe -->
    <g transform="translate(178, 428) rotate(-138)">
      <ellipse cx="0" cy="-6" rx="2.3" ry="6.5"/>
      <ellipse cx="-6" cy="-3" rx="1.8" ry="4.5" transform="rotate(-28 -6 -3)"/>
      <ellipse cx="6" cy="-3" rx="1.8" ry="4.5" transform="rotate(28 6 -3)"/>
      <circle cx="0" cy="4" r="2"/>
    </g>
    <!-- Left lobe 2 -->
    <g transform="translate(158, 366) rotate(-115)">
      <ellipse cx="0" cy="-6" rx="2.3" ry="6.5"/>
      <ellipse cx="-6" cy="-3" rx="1.8" ry="4.5" transform="rotate(-28 -6 -3)"/>
      <ellipse cx="6" cy="-3" rx="1.8" ry="4.5" transform="rotate(28 6 -3)"/>
      <circle cx="0" cy="4" r="2"/>
    </g>
    <!-- Left lobe 3 -->
    <g transform="translate(152, 294) rotate(-95)">
      <ellipse cx="0" cy="-6" rx="2.3" ry="6.5"/>
      <ellipse cx="-6" cy="-3" rx="1.8" ry="4.5" transform="rotate(-28 -6 -3)"/>
      <ellipse cx="6" cy="-3" rx="1.8" ry="4.5" transform="rotate(28 6 -3)"/>
      <circle cx="0" cy="4" r="2"/>
    </g>
    <!-- Left lobe 4 -->
    <g transform="translate(164, 218) rotate(-72)">
      <ellipse cx="0" cy="-6" rx="2.3" ry="6.5"/>
      <ellipse cx="-6" cy="-3" rx="1.8" ry="4.5" transform="rotate(-28 -6 -3)"/>
      <ellipse cx="6" cy="-3" rx="1.8" ry="4.5" transform="rotate(28 6 -3)"/>
      <circle cx="0" cy="4" r="2"/>
    </g>
    <!-- Left lobe 5 -->
    <g transform="translate(198, 150) rotate(-52)">
      <ellipse cx="0" cy="-6" rx="2.3" ry="6.5"/>
      <ellipse cx="-6" cy="-3" rx="1.8" ry="4.5" transform="rotate(-28 -6 -3)"/>
      <ellipse cx="6" cy="-3" rx="1.8" ry="4.5" transform="rotate(28 6 -3)"/>
      <circle cx="0" cy="4" r="2"/>
    </g>
    <!-- Left lobe 6 -->
    <g transform="translate(254, 96) rotate(-34)">
      <ellipse cx="0" cy="-6" rx="2.3" ry="6.5"/>
      <ellipse cx="-6" cy="-3" rx="1.8" ry="4.5" transform="rotate(-28 -6 -3)"/>
      <ellipse cx="6" cy="-3" rx="1.8" ry="4.5" transform="rotate(28 6 -3)"/>
      <circle cx="0" cy="4" r="2"/>
    </g>
    <!-- Center Top-Left -->
    <g transform="translate(325, 58) rotate(-16)">
      <ellipse cx="0" cy="-6" rx="2.3" ry="6.5"/>
      <ellipse cx="-6" cy="-3" rx="1.8" ry="4.5" transform="rotate(-28 -6 -3)"/>
      <ellipse cx="6" cy="-3" rx="1.8" ry="4.5" transform="rotate(28 6 -3)"/>
      <circle cx="0" cy="4" r="2"/>
    </g>
    <!-- Center Crown -->
    <g transform="translate(400, 38) rotate(0)">
      <ellipse cx="0" cy="-6" rx="2.3" ry="6.5"/>
      <ellipse cx="-6" cy="-3" rx="1.8" ry="4.5" transform="rotate(-28 -6 -3)"/>
      <ellipse cx="6" cy="-3" rx="1.8" ry="4.5" transform="rotate(28 6 -3)"/>
      <circle cx="0" cy="4" r="2"/>
    </g>
    <!-- Center Top-Right -->
    <g transform="translate(475, 58) rotate(16)">
      <ellipse cx="0" cy="-6" rx="2.3" ry="6.5"/>
      <ellipse cx="-6" cy="-3" rx="1.8" ry="4.5" transform="rotate(-28 -6 -3)"/>
      <ellipse cx="6" cy="-3" rx="1.8" ry="4.5" transform="rotate(28 6 -3)"/>
      <circle cx="0" cy="4" r="2"/>
    </g>
    <!-- Right lobe 6 -->
    <g transform="translate(546, 96) rotate(34)">
      <ellipse cx="0" cy="-6" rx="2.3" ry="6.5"/>
      <ellipse cx="-6" cy="-3" rx="1.8" ry="4.5" transform="rotate(-28 -6 -3)"/>
      <ellipse cx="6" cy="-3" rx="1.8" ry="4.5" transform="rotate(28 6 -3)"/>
      <circle cx="0" cy="4" r="2"/>
    </g>
    <!-- Right lobe 5 -->
    <g transform="translate(602, 150) rotate(52)">
      <ellipse cx="0" cy="-6" rx="2.3" ry="6.5"/>
      <ellipse cx="-6" cy="-3" rx="1.8" ry="4.5" transform="rotate(-28 -6 -3)"/>
      <ellipse cx="6" cy="-3" rx="1.8" ry="4.5" transform="rotate(28 6 -3)"/>
      <circle cx="0" cy="4" r="2"/>
    </g>
    <!-- Right lobe 4 -->
    <g transform="translate(636, 218) rotate(72)">
      <ellipse cx="0" cy="-6" rx="2.3" ry="6.5"/>
      <ellipse cx="-6" cy="-3" rx="1.8" ry="4.5" transform="rotate(-28 -6 -3)"/>
      <ellipse cx="6" cy="-3" rx="1.8" ry="4.5" transform="rotate(28 6 -3)"/>
      <circle cx="0" cy="4" r="2"/>
    </g>
    <!-- Right lobe 3 -->
    <g transform="translate(648, 294) rotate(95)">
      <ellipse cx="0" cy="-6" rx="2.3" ry="6.5"/>
      <ellipse cx="-6" cy="-3" rx="1.8" ry="4.5" transform="rotate(-28 -6 -3)"/>
      <ellipse cx="6" cy="-3" rx="1.8" ry="4.5" transform="rotate(28 6 -3)"/>
      <circle cx="0" cy="4" r="2"/>
    </g>
    <!-- Right lobe 2 -->
    <g transform="translate(642, 366) rotate(115)">
      <ellipse cx="0" cy="-6" rx="2.3" ry="6.5"/>
      <ellipse cx="-6" cy="-3" rx="1.8" ry="4.5" transform="rotate(-28 -6 -3)"/>
      <ellipse cx="6" cy="-3" rx="1.8" ry="4.5" transform="rotate(28 6 -3)"/>
      <circle cx="0" cy="4" r="2"/>
    </g>
    <!-- Right bottom lobe -->
    <g transform="translate(622, 428) rotate(138)">
      <ellipse cx="0" cy="-6" rx="2.3" ry="6.5"/>
      <ellipse cx="-6" cy="-3" rx="1.8" ry="4.5" transform="rotate(-28 -6 -3)"/>
      <ellipse cx="6" cy="-3" rx="1.8" ry="4.5" transform="rotate(28 6 -3)"/>
      <circle cx="0" cy="4" r="2"/>
    </g>
  </g>
</g>

<!-- ========================================================================= -->
<!-- LAYER 2: BACK BOB HAIR & FLYAWAY STRANDS                                  -->
<!-- ========================================================================= -->
<g id="mc-coord-layer-back-hair">
  <!-- Outer Loose Flyaway Strands Left & Right -->
  <path d="M 168 398 C 122 475, 118 555, 152 612 C 134 550, 145 480, 180 420 Z"
        fill="url(#mc-coord-hair-main-grad)" stroke="#2c3148" stroke-width="2"/>
  <path d="M 632 398 C 678 475, 682 555, 648 612 C 666 550, 655 480, 620 420 Z"
        fill="url(#mc-coord-hair-main-grad)" stroke="#2c3148" stroke-width="2"/>

  <!-- Main Back Bob Silhouette -->
  <path d="M 195 270
           C 142 365, 136 530, 198 638
           C 225 668, 280 682, 400 682
           C 520 682, 575 668, 602 638
           C 664 530, 658 365, 605 270
           C 550 160, 480 120, 400 120
           C 320 120, 250 160, 195 270 Z"
        fill="url(#mc-coord-hair-back-grad)" stroke="#25293e" stroke-width="2.5"/>

  <!-- Deep Interior Neck/Hair Shadow -->
  <path d="M 245 500 C 255 605, 310 665, 400 665 C 490 665, 545 605, 555 500 Z"
        fill="#39415e" opacity="0.85"/>

  <!-- Layered Lower Bob Tips (Left) -->
  <path d="M 178 425 C 155 510, 172 595, 224 648 C 204 595, 200 520, 212 455 Z"
        fill="url(#mc-coord-hair-main-grad)" stroke="#2c3148" stroke-width="2"/>
  <path d="M 202 465 C 188 545, 210 618, 260 660 C 242 608, 236 540, 245 480 Z"
        fill="url(#mc-coord-hair-shadow-strand)" stroke="#2c3148" stroke-width="2"/>

  <!-- Layered Lower Bob Tips (Right) -->
  <path d="M 622 425 C 645 510, 628 595, 576 648 C 596 595, 600 520, 588 455 Z"
        fill="url(#mc-coord-hair-main-grad)" stroke="#2c3148" stroke-width="2"/>
  <path d="M 598 465 C 612 545, 590 618, 540 660 C 558 608, 564 540, 555 480 Z"
        fill="url(#mc-coord-hair-shadow-strand)" stroke="#2c3148" stroke-width="2"/>
</g>

<!-- ========================================================================= -->
<!-- LAYER 3: NECK, TORSO & MAID OUTFIT                                        -->
<!-- ========================================================================= -->
<g id="mc-coord-layer-body">
  <!-- Neck Column -->
  <path d="M 332 560 L 332 645 L 468 645 L 468 560 Z"
        fill="url(#mc-coord-neck-skin-grad)" stroke="#5c332d" stroke-width="2"/>
  <!-- Subtle Neck Tendon / Shadow -->
  <path d="M 355 585 C 362 615, 368 632, 372 645" fill="none" stroke="#c98876" stroke-width="3" opacity="0.5"/>
  <path d="M 445 585 C 438 615, 432 632, 428 645" fill="none" stroke="#c98876" stroke-width="3" opacity="0.5"/>

  <!-- Upright Ruffled White Collar (Behind/Around Choker) -->
  <g id="mc-coord-collar-ruffles">
    <path d="M 316 598
             C 312 586, 326 584, 332 595
             C 334 584, 352 586, 356 602
             C 362 590, 382 592, 388 608
             C 395 595, 405 595, 412 608
             C 418 592, 438 590, 444 602
             C 448 586, 466 584, 468 595
             C 474 584, 488 586, 484 598
             L 476 642
             C 445 662, 355 662, 324 642 Z"
          fill="url(#mc-coord-white-frill-grad)" stroke="#2c3148" stroke-width="2.2" stroke-linejoin="round"/>
    <!-- Collar Pleat Creases -->
    <path d="M 336 600 L 342 636 M 362 605 L 366 642 M 388 610 L 390 645 M 412 610 L 410 645 M 438 605 L 434 642 M 464 600 L 458 636"
          stroke="#9aa8c7" stroke-width="2" stroke-linecap="round"/>
  </g>

  <!-- Black Velvet Choker Ribbon -->
  <path d="M 323 628 C 358 662, 442 662, 477 628 L 479 644 C 442 678, 358 678, 321 644 Z"
        fill="#1b1c24" stroke="#101116" stroke-width="2"/>

  <!-- White Bib Top Triangle (Under Collar) -->
  <path d="M 321 644 C 358 678, 442 678, 479 644 L 520 676 C 460 720, 340 720, 280 676 Z"
        fill="url(#mc-coord-white-frill-grad)" stroke="#2c3148" stroke-width="2.2"/>
  <!-- Subtle Bib Bow/Pleat Lines -->
  <path d="M 365 668 L 325 692 M 435 668 L 475 692 M 400 672 L 400 704"
        stroke="#b0bdd9" stroke-width="2" stroke-linecap="round"/>

  <!-- Black Puff Sleeves (Left & Right) -->
  <g id="mc-coord-black-puff-sleeves">
    <!-- Left Sleeve -->
    <path d="M 162 688
             C 98 730, 56 845, 42 895
             C 38 925, 68 958, 92 975
             L 195 975
             L 230 760 Z"
          fill="url(#mc-coord-dress-black-grad)" stroke="#12131a" stroke-width="2.5"/>
    <!-- Left Sleeve Cloth Folds -->
    <path d="M 55 895 C 85 905, 118 935, 135 960" fill="none" stroke="#393b4a" stroke-width="4" stroke-linecap="round"/>
    <path d="M 85 835 C 115 865, 138 900, 152 940" fill="none" stroke="#14151c" stroke-width="5" stroke-linecap="round"/>
    <!-- Left Sleeve Bottom White Cuff Rim -->
    <path d="M 88 968 L 178 968 L 182 1000 L 86 1000 Z" fill="#d9e0f2" stroke="#2c3148" stroke-width="2"/>

    <!-- Right Sleeve -->
    <path d="M 638 688
             C 702 730, 744 845, 758 895
             C 762 925, 732 958, 708 975
             L 605 975
             L 570 760 Z"
          fill="url(#mc-coord-dress-black-grad)" stroke="#12131a" stroke-width="2.5"/>
    <!-- Right Sleeve Cloth Folds -->
    <path d="M 745 895 C 715 905, 682 935, 665 960" fill="none" stroke="#393b4a" stroke-width="4" stroke-linecap="round"/>
    <path d="M 715 835 C 685 865, 662 900, 648 940" fill="none" stroke="#14151c" stroke-width="5" stroke-linecap="round"/>
    <!-- Right Sleeve Bottom White Cuff Rim -->
    <path d="M 712 968 L 622 968 L 618 1000 L 714 1000 Z" fill="#d9e0f2" stroke="#2c3148" stroke-width="2"/>
  </g>

  <!-- Main Black Maid Dress Bodice Shoulders -->
  <path d="M 205 668 L 320 658 L 500 658 L 595 668 L 620 885 L 180 885 Z"
        fill="url(#mc-coord-dress-black-grad)" stroke="#15161e" stroke-width="2.5"/>

  <!-- Chest / Cleavage Window (Sweetheart Cutout) -->
  <g id="mc-coord-chest-area">
    <path d="M 272 795
             C 310 735, 490 735, 528 795
             L 542 930
             L 258 930 Z"
          fill="url(#mc-coord-chest-skin-grad)"/>

    <!-- Soft Breast Shading & Cleavage Line -->
    <path d="M 398 818 C 392 855, 398 898, 400 932"
          fill="none" stroke="#b06252" stroke-width="3" stroke-linecap="round"/>
    <path d="M 398 835 C 370 810, 320 812, 285 845"
          fill="none" stroke="#dda08d" stroke-width="4" opacity="0.6" stroke-linecap="round"/>
    <path d="M 402 835 C 430 810, 480 812, 515 845"
          fill="none" stroke="#dda08d" stroke-width="4" opacity="0.6" stroke-linecap="round"/>

    <!-- Soft Gloss Highlights on Chest -->
    <ellipse cx="352" cy="842" rx="14" ry="8" transform="rotate(-15 352 842)" fill="#ffffff" opacity="0.45"/>
    <circle cx="348" cy="860" r="4" fill="#ffffff" opacity="0.5"/>
    <ellipse cx="448" cy="842" rx="14" ry="8" transform="rotate(15 448 842)" fill="#ffffff" opacity="0.45"/>
    <circle cx="452" cy="860" r="4" fill="#ffffff" opacity="0.5"/>
  </g>

  <!-- White Sweetheart Apron Bodice -->
  <g id="mc-coord-sweetheart-apron">
    <path d="M 265 868
             C 318 855, 376 882, 400 926
             C 424 882, 482 855, 535 868
             L 566 1000
             L 234 1000 Z"
          fill="url(#mc-coord-white-frill-grad)" stroke="#2c3148" stroke-width="2.5" stroke-linejoin="round"/>

    <!-- Apron Vertical Shading Creases -->
    <path d="M 332 878 C 345 930, 355 968, 362 1000 L 395 1000 L 400 926 Z" fill="url(#mc-coord-apron-fold-grad)"/>
    <path d="M 468 878 C 455 930, 445 968, 438 1000 L 405 1000 L 400 926 Z" fill="url(#mc-coord-apron-fold-grad)"/>
    <path d="M 275 915 C 282 955, 292 980, 302 1000" fill="none" stroke="#b5c2de" stroke-width="3" stroke-linecap="round"/>
    <path d="M 525 915 C 518 955, 508 980, 498 1000" fill="none" stroke="#b5c2de" stroke-width="3" stroke-linecap="round"/>
  </g>

  <!-- White Shoulder Straps & Ruffled Shoulder Frills -->
  <g id="mc-coord-shoulder-frills">
    <!-- Left Ruffled Frill -->
    <path d="M 225 656
             L 168 628
             C 122 622, 120 672, 134 705
             C 118 718, 122 762, 146 778
             C 134 798, 145 832, 172 848
             L 215 872
             L 232 765 Z"
          fill="url(#mc-coord-white-frill-grad)" stroke="#2c3148" stroke-width="2.4" stroke-linejoin="round"/>
    <!-- Left Frill Fold Details -->
    <path d="M 134 705 L 198 716 M 146 778 L 202 772 M 162 668 L 208 688"
          stroke="#9aa8c7" stroke-width="2.5" stroke-linecap="round"/>

    <!-- Right Ruffled Frill -->
    <path d="M 575 656
             L 632 628
             C 678 622, 680 672, 666 705
             C 682 718, 678 762, 654 778
             C 666 798, 655 832, 628 848
             L 585 872
             L 568 765 Z"
          fill="url(#mc-coord-white-frill-grad)" stroke="#2c3148" stroke-width="2.4" stroke-linejoin="round"/>
    <!-- Right Frill Fold Details -->
    <path d="M 666 705 L 602 716 M 654 778 L 598 772 M 638 668 L 592 688"
          stroke="#9aa8c7" stroke-width="2.5" stroke-linecap="round"/>

    <!-- Left & Right White Apron Straps -->
    <path d="M 232 664 L 270 672 L 238 852 L 200 842 Z"
          fill="url(#mc-coord-white-frill-grad)" stroke="#2c3148" stroke-width="2.2"/>
    <path d="M 568 664 L 530 672 L 562 852 L 600 842 Z"
          fill="url(#mc-coord-white-frill-grad)" stroke="#2c3148" stroke-width="2.2"/>
  </g>

  <!-- ===================================================================== -->
  <!-- SUB-LAYER 3B: FOREARMS, WHITE CUFFS & CLASPED HANDS                   -->
  <!-- ===================================================================== -->
  <g id="mc-coord-layer-hands" filter="url(#mc-coord-hand-shadow)">
    <!-- Left Forearm (Entering from bottom-left) -->
    <path d="M 128 1005 L 182 885 L 256 912 L 236 1005 Z"
          fill="url(#mc-coord-hand-skin-grad)" stroke="#6e3a32" stroke-width="2.2"/>
    <!-- Right Forearm (Entering from bottom-right) -->
    <path d="M 672 1005 L 618 885 L 544 912 L 564 1005 Z"
          fill="url(#mc-coord-hand-skin-grad)" stroke="#6e3a32" stroke-width="2.2"/>

    <!-- Politely Clasped Hands in front of chest -->
    <g id="mc-coord-clasped-hands">
      <!-- Base Palms & Wrists Bridge -->
      <path d="M 212 802
               C 235 752, 295 708, 355 692
               L 445 692
               C 505 708, 565 752, 588 802
               L 532 842
               C 495 812, 465 794, 400 792
               C 335 794, 305 812, 268 842 Z"
            fill="url(#mc-coord-hand-skin-grad)" stroke="#6e3a32" stroke-width="2.2" stroke-linejoin="round"/>

      <!-- Top Thumb / Finger Tuck (Under Chin/Collar) -->
      <path d="M 352 682 C 378 678, 422 678, 456 686 C 468 689, 466 699, 450 700 C 415 701, 375 698, 352 692 Z"
            fill="#fbe0cf" stroke="#6e3a32" stroke-width="2"/>

      <!-- Interlaced Finger 1 (Upper Finger pointing Left-to-Right) -->
      <path d="M 328 702 C 365 694, 425 694, 468 704 C 478 707, 476 720, 460 721 C 418 721, 365 718, 330 715 Z"
            fill="url(#mc-coord-hand-skin-grad)" stroke="#6e3a32" stroke-width="2"/>

      <!-- Interlaced Finger 2 (Upper-Mid Finger pointing Right-to-Left) -->
      <path d="M 476 722 C 435 715, 375 716, 334 725 C 324 728, 326 741, 342 742 C 384 742, 435 738, 474 736 Z"
            fill="url(#mc-coord-hand-skin-grad)" stroke="#6e3a32" stroke-width="2"/>

      <!-- Interlaced Finger 3 (Lower-Mid Finger pointing Left-to-Right) -->
      <path d="M 336 742 C 378 737, 434 740, 474 749 C 484 752, 480 765, 464 765 C 422 764, 375 760, 340 756 Z"
            fill="url(#mc-coord-hand-skin-grad)" stroke="#6e3a32" stroke-width="2"/>

      <!-- Interlaced Finger 4 (Pinky Finger pointing Right-to-Left) -->
      <path d="M 456 767 C 420 763, 382 764, 352 770 C 342 773, 345 785, 360 786 C 392 786, 426 786, 452 784 Z"
            fill="url(#mc-coord-hand-skin-grad)" stroke="#6e3a32" stroke-width="2"/>

      <!-- Delicate Fingernails & Knuckle Creases -->
      <g stroke="#8c4c42" stroke-width="1.3" fill="#fff6f0" opacity="0.85">
        <path d="M 464 706 C 472 708, 472 717, 463 719 Z"/>
        <path d="M 338 727 C 330 729, 330 738, 339 740 Z"/>
        <path d="M 470 751 C 478 753, 478 762, 469 763 Z"/>
        <path d="M 356 772 C 348 774, 348 782, 357 784 Z"/>
      </g>
    </g>

    <!-- Crisp White Wrist Cuffs (Left & Right) -->
    <g id="mc-coord-wrist-cuffs">
      <!-- Left Wrist Cuff -->
      <path d="M 206 798
               C 232 820, 260 832, 282 836
               L 258 922
               C 220 932, 180 914, 164 892 Z"
            fill="url(#mc-coord-white-frill-grad)" stroke="#2c3148" stroke-width="2.4" stroke-linejoin="round"/>
      <!-- Left Cuff Inner Opening Rim -->
      <path d="M 206 798 C 198 815, 215 835, 282 836" fill="none" stroke="#96a4c4" stroke-width="2.5"/>

      <!-- Right Wrist Cuff -->
      <path d="M 594 798
               C 568 820, 540 832, 518 836
               L 542 922
               C 580 932, 620 914, 636 892 Z"
            fill="url(#mc-coord-white-frill-grad)" stroke="#2c3148" stroke-width="2.4" stroke-linejoin="round"/>
      <!-- Right Cuff Inner Opening Rim -->
      <path d="M 594 798 C 602 815, 585 835, 518 836" fill="none" stroke="#96a4c4" stroke-width="2.5"/>
    </g>
  </g>
</g>

<!-- ========================================================================= -->
<!-- LAYER 4: HEAD BASE, EARS & FACE CONTOUR                                   -->
<!-- ========================================================================= -->
<g id="mc-coord-layer-head" filter="url(#mc-coord-chin-shadow)">
  <!-- Left & Right Ears -->
  <path d="M 248 435 C 232 438, 234 485, 258 502 C 266 508, 274 502, 272 488 Z"
        fill="url(#mc-coord-face-skin-grad)" stroke="#6e3a32" stroke-width="2"/>
  <path d="M 248 456 C 244 470, 250 484, 260 490" fill="none" stroke="#d48c7a" stroke-width="2" stroke-linecap="round"/>

  <path d="M 552 435 C 568 438, 566 485, 542 502 C 534 508, 526 502, 528 488 Z"
        fill="url(#mc-coord-face-skin-grad)" stroke="#6e3a32" stroke-width="2"/>
  <path d="M 552 456 C 556 470, 550 484, 540 490" fill="none" stroke="#d48c7a" stroke-width="2" stroke-linecap="round"/>

  <!-- Main Anime Head & Chin Shape -->
  <path d="M 246 310
           C 242 405, 256 492, 294 535
           C 328 568, 374 590, 400 598
           C 426 590, 472 568, 506 535
           C 544 492, 558 405, 554 310
           C 548 210, 485 170, 400 170
           C 315 170, 252 210, 246 310 Z"
        fill="url(#mc-coord-face-skin-grad)" stroke="#63322b" stroke-width="2.3" stroke-linejoin="round"/>

  <!-- ===================================================================== -->
  <!-- SUB-LAYER 4B: FACIAL FEATURES (Blush, Eyes, Nose, Smile, Brows)       -->
  <!-- ===================================================================== -->
  <g id="mc-coord-layer-face-features">
    
    <!-- Soft Cheek Blush -->
    <ellipse cx="298" cy="476" rx="52" ry="30" fill="url(#mc-coord-cheek-blush)"/>
    <ellipse cx="502" cy="476" rx="52" ry="30" fill="url(#mc-coord-cheek-blush)"/>
    <!-- Anime Blush Hatch Dashes -->
    <g stroke="#ec7a74" stroke-width="1.6" stroke-linecap="round" opacity="0.45">
      <line x1="276" y1="478" x2="284" y2="468"/>
      <line x1="288" y1="480" x2="296" y2="470"/>
      <line x1="300" y1="480" x2="308" y2="470"/>
      <line x1="312" y1="478" x2="320" y2="468"/>

      <line x1="480" y1="468" x2="488" y2="478"/>
      <line x1="492" y1="470" x2="500" y2="480"/>
      <line x1="504" y1="470" x2="512" y2="480"/>
      <line x1="516" y1="468" x2="524" y2="478"/>
    </g>

    <!-- ================================================================= -->
    <!-- EYES CONTAINER (Blinks smoothly via scaleY)                       -->
    <!-- ================================================================= -->
    <g id="mc-coord-eyes-blink-wrapper" style="transform-origin: 400px 428px;">
      
      <!-- LEFT EYE (Viewer's Left) -->
      <g id="mc-coord-eye-left">
        <!-- Sclera Base -->
        <path d="M 259 428 C 276 402, 330 403, 353 426 C 344 452, 314 456, 283 453 C 269 450, 262 440, 259 428 Z"
              fill="url(#mc-coord-sclera-grad)"/>

        <!-- Clipped Iris & Pupil (Tracks Mouse) -->
        <g clip-path="url(#mc-coord-left-eye-clip)">
          <g class="mc-coord-iris-mover">
            <!-- Main Golden-Brown Iris Oval -->
            <ellipse cx="308" cy="429" rx="26" ry="27" fill="url(#mc-coord-iris-amber-grad)" stroke="#2b130e" stroke-width="2"/>
            <!-- Warm Bottom Amber Glow -->
            <ellipse cx="308" cy="436" rx="21" ry="18" fill="url(#mc-coord-iris-lower-glow)"/>
            <!-- Subtle Iris Spokes -->
            <path d="M 290 426 L 298 428 M 326 426 L 318 428 M 294 442 L 301 436 M 322 442 L 315 436"
                  stroke="#592816" stroke-width="1.5" stroke-linecap="round" opacity="0.55"/>
            <!-- Deep Pupil -->
            <ellipse cx="308" cy="427" rx="10.5" ry="11.5" fill="#1f0d09"/>
            <ellipse cx="308" cy="427" rx="6" ry="7" fill="#3a1912"/>

            <!-- Catchlights (Secondary Parallax) -->
            <g class="mc-coord-catchlight-mover">
              <!-- Primary Upper-Left Catchlight -->
              <ellipse cx="295" cy="417" rx="7.5" ry="6" transform="rotate(-18 295 417)" fill="#ffffff"/>
              <!-- Secondary Small Right Catchlight -->
              <circle cx="321" cy="423" r="3.2" fill="#ffffff" opacity="0.92"/>
              <!-- Bottom Tiny Sparkle -->
              <ellipse cx="305" cy="444" rx="4.5" ry="2" fill="#fffbe6" opacity="0.75"/>
            </g>
          </g>
          <!-- Upper Sclera Eyelid Cast Shadow -->
          <path d="M 255 418 C 280 400, 335 402, 358 424 L 358 400 L 255 400 Z"
                fill="#4a2525" opacity="0.28"/>
        </g>

        <!-- Eyelid Crease Line (Double Eyelid) -->
        <path d="M 264 398 C 288 386, 328 388, 348 404"
              fill="none" stroke="#6e3b32" stroke-width="2" stroke-linecap="round"/>

        <!-- Rich Dark-Brown Upper Eyelash Arch -->
        <path d="M 248 430
                 C 262 414, 276 399, 308 399
                 C 332 399, 348 410, 358 423
                 C 344 418, 330 410, 306 410
                 C 280 410, 266 420, 255 433 Z"
              fill="#2b120e" stroke="#1c0a07" stroke-width="1"/>
        <!-- Outer Winged Lash Spikes -->
        <path d="M 255 426 L 243 422 L 258 418 Z" fill="#2b120e"/>
        <path d="M 264 415 L 254 409 L 270 409 Z" fill="#2b120e"/>

        <!-- Lower Eyelash Line -->
        <path d="M 268 446 C 286 456, 324 456, 344 445"
              fill="none" stroke="#5e2e24" stroke-width="2.2" stroke-linecap="round"/>
      </g>

      <!-- RIGHT EYE (Viewer's Right) -->
      <g id="mc-coord-eye-right">
        <!-- Sclera Base -->
        <path d="M 541 428 C 524 402, 470 403, 447 426 C 456 452, 486 456, 517 453 C 531 450, 538 440, 541 428 Z"
              fill="url(#mc-coord-sclera-grad)"/>

        <!-- Clipped Iris & Pupil (Tracks Mouse) -->
        <g clip-path="url(#mc-coord-right-eye-clip)">
          <g class="mc-coord-iris-mover">
            <!-- Main Golden-Brown Iris Oval -->
            <ellipse cx="492" cy="429" rx="26" ry="27" fill="url(#mc-coord-iris-amber-grad)" stroke="#2b130e" stroke-width="2"/>
            <!-- Warm Bottom Amber Glow -->
            <ellipse cx="492" cy="436" rx="21" ry="18" fill="url(#mc-coord-iris-lower-glow)"/>
            <!-- Subtle Iris Spokes -->
            <path d="M 474 426 L 482 428 M 510 426 L 502 428 M 478 442 L 485 436 M 506 442 L 499 436"
                  stroke="#592816" stroke-width="1.5" stroke-linecap="round" opacity="0.55"/>
            <!-- Deep Pupil -->
            <ellipse cx="492" cy="427" rx="10.5" ry="11.5" fill="#1f0d09"/>
            <ellipse cx="492" cy="427" rx="6" ry="7" fill="#3a1912"/>

            <!-- Catchlights (Secondary Parallax) -->
            <g class="mc-coord-catchlight-mover">
              <!-- Primary Upper-Left Catchlight -->
              <ellipse cx="479" cy="417" rx="7.5" ry="6" transform="rotate(-18 479 417)" fill="#ffffff"/>
              <!-- Secondary Small Right Catchlight -->
              <circle cx="505" cy="423" r="3.2" fill="#ffffff" opacity="0.92"/>
              <!-- Bottom Tiny Sparkle -->
              <ellipse cx="489" cy="444" rx="4.5" ry="2" fill="#fffbe6" opacity="0.75"/>
            </g>
          </g>
          <!-- Upper Sclera Eyelid Cast Shadow -->
          <path d="M 545 418 C 520 400, 465 402, 442 424 L 442 400 L 545 400 Z"
                fill="#4a2525" opacity="0.28"/>
        </g>

        <!-- Eyelid Crease Line (Double Eyelid) -->
        <path d="M 536 398 C 512 386, 472 388, 452 404"
              fill="none" stroke="#6e3b32" stroke-width="2" stroke-linecap="round"/>

        <!-- Rich Dark-Brown Upper Eyelash Arch -->
        <path d="M 552 430
                 C 538 414, 524 399, 492 399
                 C 468 399, 452 410, 442 423
                 C 456 418, 470 410, 494 410
                 C 520 410, 534 420, 545 433 Z"
              fill="#2b120e" stroke="#1c0a07" stroke-width="1"/>
        <!-- Outer Winged Lash Spikes -->
        <path d="M 545 426 L 557 422 L 542 418 Z" fill="#2b120e"/>
        <path d="M 536 415 L 546 409 L 530 409 Z" fill="#2b120e"/>

        <!-- Lower Eyelash Line -->
        <path d="M 532 446 C 514 456, 476 456, 456 445"
              fill="none" stroke="#5e2e24" stroke-width="2.2" stroke-linecap="round"/>
      </g>
    </g>

    <!-- Delicate Nose Highlight & Shadow Dot -->
    <g id="mc-coord-nose-group">
      <!-- Soft Nose Bridge Highlight -->
      <ellipse cx="400" cy="472" rx="4.5" ry="7.5" fill="#ffffff" opacity="0.82"/>
      <!-- Tiny Nose Nostril / Shadow Tick -->
      <path d="M 399 484 L 401 493" stroke="#753d34" stroke-width="2.2" stroke-linecap="round"/>
      <path d="M 401 485 C 406 488, 406 492, 401 493" fill="#e5ab98" opacity="0.6"/>
    </g>

    <!-- Gentle Polite Smile -->
    <g id="mc-coord-mouth-group">
      <!-- Soft Lower Lip Tint -->
      <path d="M 378 538 C 390 546, 410 546, 422 538 C 412 549, 388 549, 378 538 Z"
            fill="#f49d94" opacity="0.55"/>
      <!-- Main Smile Line -->
      <path id="mc-coord-mouth-path" d="M 365 534 C 384 544, 416 544, 435 534"
            fill="none" stroke="#783932" stroke-width="2.6" stroke-linecap="round"/>
      <!-- Tiny Lip Gloss Highlight -->
      <ellipse cx="400" cy="542" rx="8" ry="2" fill="#ffffff" opacity="0.65"/>
    </g>

    <!-- Eyebrows (Softly visible through bangs) -->
    <g id="mc-coord-eyebrows-group" opacity="0.85">
      <path d="M 266 364 C 288 352, 326 353, 348 362"
            fill="none" stroke="#5c4855" stroke-width="3.2" stroke-linecap="round"/>
      <path d="M 534 364 C 512 352, 474 353, 452 362"
            fill="none" stroke="#5c4855" stroke-width="3.2" stroke-linecap="round"/>
    </g>

  </g>
</g>

<!-- ========================================================================= -->
<!-- LAYER 5: FRONT BANGS & SIDE LOCKS (Framing the Face)                      -->
<!-- ========================================================================= -->
<g id="mc-coord-layer-front-hair" filter="url(#mc-coord-bang-shadow)">
  
  <!-- Left Cheek-Framing Side Locks -->
  <path d="M 245 210
           C 198 300, 195 450, 232 585
           C 248 632, 278 672, 302 695
           C 278 625, 260 545, 262 465
           C 265 390, 282 310, 315 240 Z"
        fill="url(#mc-coord-hair-main-grad)" stroke="#2c3148" stroke-width="2.2" stroke-linejoin="round"/>

  <!-- Inner Left Cheek Strand curving toward chin -->
  <path d="M 262 325
           C 242 405, 255 475, 302 518
           C 276 472, 272 412, 288 345 Z"
        fill="url(#mc-coord-hair-bangs-grad)" stroke="#2c3148" stroke-width="1.8"/>

  <!-- Right Cheek-Framing Side Locks -->
  <path d="M 555 210
           C 602 300, 605 450, 568 585
           C 552 632, 522 672, 498 695
           C 522 625, 540 545, 538 465
           C 535 390, 518 310, 485 240 Z"
        fill="url(#mc-coord-hair-main-grad)" stroke="#2c3148" stroke-width="2.2" stroke-linejoin="round"/>

  <!-- Inner Right Cheek Strand curving toward chin -->
  <path d="M 538 325
           C 558 405, 545 475, 498 518
           C 524 472, 528 412, 512 345 Z"
        fill="url(#mc-coord-hair-bangs-grad)" stroke="#2c3148" stroke-width="1.8"/>

  <!-- Crown & Forehead Layered Bangs -->
  <!-- Left Sweeping Forehead Bangs -->
  <path d="M 335 165
           C 278 215, 244 315, 252 415
           C 276 365, 310 302, 342 242 Z"
        fill="url(#mc-coord-hair-bangs-grad)" stroke="#2c3148" stroke-width="2"/>

  <path d="M 358 180
           C 315 245, 286 335, 278 405
           C 308 355, 338 292, 368 232 Z"
        fill="url(#mc-coord-hair-main-grad)" stroke="#2c3148" stroke-width="1.9"/>

  <!-- Right Sweeping Forehead Bangs -->
  <path d="M 465 165
           C 522 215, 556 315, 548 415
           C 524 365, 490 302, 458 242 Z"
        fill="url(#mc-coord-hair-bangs-grad)" stroke="#2c3148" stroke-width="2"/>

  <path d="M 442 180
           C 485 245, 514 335, 522 405
           C 492 355, 462 292, 432 232 Z"
        fill="url(#mc-coord-hair-main-grad)" stroke="#2c3148" stroke-width="1.9"/>

  <!-- Center Parted Overlapping V-Bangs (Signature Silver Locks between the eyes) -->
  <!-- Center-Left Lock -->
  <path d="M 368 158
           C 330 245, 328 345, 386 426
           C 365 362, 368 288, 392 218 Z"
        fill="url(#mc-coord-hair-bangs-grad)" stroke="#2c3148" stroke-width="2"/>

  <!-- Center-Right Lock -->
  <path d="M 432 158
           C 470 245, 472 345, 414 426
           C 435 362, 432 288, 408 218 Z"
        fill="url(#mc-coord-hair-main-grad)" stroke="#2c3148" stroke-width="2"/>

  <!-- Primary Central Forehead Strand -->
  <path d="M 400 140
           C 345 235, 355 352, 432 436
           C 424 368, 438 295, 452 225
           C 435 182, 418 155, 400 140 Z"
        fill="url(#mc-coord-hair-bangs-grad)" stroke="#2c3148" stroke-width="2.2" stroke-linejoin="round"/>

  <!-- Internal Hair Strand Detail Lines -->
  <path d="M 396 195 C 382 275, 392 348, 422 412" fill="none" stroke="#8e9ec4" stroke-width="2" stroke-linecap="round"/>
  <path d="M 424 220 C 414 285, 416 335, 426 385" fill="none" stroke="#ffffff" stroke-width="2.5" stroke-linecap="round" opacity="0.8"/>

  <!-- Translucent Eyebrow Overlay (Anime stylistic see-through bangs effect) -->
  <path d="M 272 362 C 292 352, 325 353, 344 361" fill="none" stroke="#5c4855" stroke-width="2.2" stroke-linecap="round" opacity="0.42"/>
  <path d="M 528 362 C 508 352, 475 353, 456 361" fill="none" stroke="#5c4855" stroke-width="2.2" stroke-linecap="round" opacity="0.42"/>

  <!-- Glossy White Anime Hair Halo Highlights -->
  <g fill="#ffffff" opacity="0.78">
    <path d="M 282 265 C 295 255, 312 258, 318 272 C 304 268, 292 268, 282 265 Z"/>
    <path d="M 518 265 C 505 255, 488 258, 482 272 C 496 268, 508 268, 518 265 Z"/>
    <ellipse cx="385" cy="245" rx="6" ry="22" transform="rotate(-8 385 245)"/>
    <ellipse cx="435" cy="252" rx="5" ry="18" transform="rotate(10 435 252)"/>
    <ellipse cx="235" cy="495" rx="5" ry="28" transform="rotate(6 235 495)" opacity="0.55"/>
    <ellipse cx="565" cy="495" rx="5" ry="28" transform="rotate(-6 565 495)" opacity="0.55"/>
  </g>
</g>

<!-- ========================================================================= -->
<!-- LAYER 6: TOP CRIMSON RIBBON BOW & ORNATE GOLD RUBY BROOCH                 -->
<!-- ========================================================================= -->
<g id="mc-coord-layer-top-bow" filter="url(#mc-coord-drop-soft)" style="transform-origin: 400px 78px;">
  
  <!-- Bow Upper Back Depth Folds -->
  <path d="M 385 55 C 335 18, 285 15, 270 42 L 360 85 Z" fill="url(#mc-coord-bow-back-grad)" stroke="#5c1224" stroke-width="1.8"/>
  <path d="M 415 55 C 465 18, 515 15, 530 42 L 440 85 Z" fill="url(#mc-coord-bow-back-grad)" stroke="#5c1224" stroke-width="1.8"/>

  <!-- Left Hanging Ribbon Tail (With swallowtail V-notch) -->
  <path d="M 382 88
           C 342 125, 294 168, 258 202
           L 310 202
           L 328 242
           C 358 195, 384 142, 396 96 Z"
        fill="url(#mc-coord-bow-crimson-grad)" stroke="#631528" stroke-width="2" stroke-linejoin="round"/>

  <!-- Right Hanging Ribbon Tail (With swallowtail V-notch) -->
  <path d="M 418 88
           C 458 125, 506 168, 542 202
           L 490 202
           L 472 242
           C 442 195, 416 142, 404 96 Z"
        fill="url(#mc-coord-bow-crimson-grad)" stroke="#631528" stroke-width="2" stroke-linejoin="round"/>

  <!-- Left Main Ribbon Loop -->
  <path d="M 388 62
           C 345 20, 282 2, 265 28
           C 245 45, 238 68, 245 88
           C 248 112, 258 135, 295 130
           C 332 125, 368 108, 390 92 Z"
        fill="url(#mc-coord-bow-crimson-grad)" stroke="#631528" stroke-width="2.2" stroke-linejoin="round"/>

  <!-- Right Main Ribbon Loop -->
  <path d="M 412 62
           C 455 20, 518 2, 535 28
           C 555 45, 562 68, 555 88
           C 552 112, 542 135, 505 130
           C 468 125, 432 108, 410 92 Z"
        fill="url(#mc-coord-bow-crimson-grad)" stroke="#631528" stroke-width="2.2" stroke-linejoin="round"/>

  <!-- Ribbon Crease Shadows inside Loops -->
  <path d="M 378 72 C 335 55, 295 58, 268 74 C 305 72, 342 78, 378 84 Z" fill="#9c2440" opacity="0.7"/>
  <path d="M 422 72 C 465 55, 505 58, 532 74 C 495 72, 458 78, 422 84 Z" fill="#9c2440" opacity="0.7"/>
  <path d="M 380 86 C 345 96, 315 104, 285 106" fill="none" stroke="#9c2440" stroke-width="3" stroke-linecap="round"/>
  <path d="M 420 86 C 455 96, 485 104, 515 106" fill="none" stroke="#9c2440" stroke-width="3" stroke-linecap="round"/>

  <!-- Ornate Gold & Ruby Center Brooch -->
  <g id="mc-coord-gold-brooch" transform="translate(400, 74)">
    <!-- Outer Scalloped Gold Filigree Ring -->
    <g fill="url(#mc-coord-gold-brooch-grad)" stroke="#5c3d08" stroke-width="1.5">
      <circle cx="0" cy="-34" r="6"/>
      <circle cx="16" cy="-30" r="5.5"/>
      <circle cx="-16" cy="-30" r="5.5"/>
      <circle cx="26" cy="-16" r="5.5"/>
      <circle cx="-26" cy="-16" r="5.5"/>
      <circle cx="29" cy="0" r="6"/>
      <circle cx="-29" cy="0" r="6"/>
      <circle cx="26" cy="16" r="5.5"/>
      <circle cx="-26" cy="16" r="5.5"/>
      <circle cx="16" cy="30" r="5.5"/>
      <circle cx="-16" cy="30" r="5.5"/>
      <circle cx="0" cy="34" r="6"/>
    </g>
    <!-- Main Gold Oval Bezel -->
    <ellipse cx="0" cy="0" rx="25" ry="31" fill="url(#mc-coord-gold-brooch-grad)" stroke="#5c3d08" stroke-width="2"/>
    <!-- Inner Gold Rim -->
    <ellipse cx="0" cy="0" rx="19" ry="25" fill="none" stroke="#fff3b8" stroke-width="1.5"/>
    <!-- Deep Crimson/Ruby Center Cabochon Gem -->
    <ellipse cx="0" cy="0" rx="16" ry="22" fill="url(#mc-coord-ruby-gem-grad)" stroke="#3d0613" stroke-width="1.5"/>
    <!-- Gem Specular Gloss Highlight -->
    <ellipse cx="-5" cy="-8" rx="4.5" ry="7" transform="rotate(-18 -5 -8)" fill="#ffffff" opacity="0.65"/>
    <circle cx="5" cy="9" r="2.2" fill="#ff9eb5" opacity="0.5"/>
  </g>

</g>
</svg>`
