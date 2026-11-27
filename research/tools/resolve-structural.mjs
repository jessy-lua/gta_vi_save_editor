// SPDX-License-Identifier: Apache-2.0
// Resolve the remaining structural hashes of the settings profile.
//
// Every candidate name is hashed with the game's JOAAT function and compared
// against the observed hash. A 32 bit hash can collide, so a match is only a
// candidate until it is confirmed by where the field sits in the document.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const webapp = path.resolve(here, '..');

function joaat(str) {
  let h = 0;
  str = String(str);
  for (let i = 0; i < str.length; i++) {
    h = (h + str.charCodeAt(i)) >>> 0;
    h = (h + (h << 10)) >>> 0;
    h = (h ^ (h >>> 6)) >>> 0;
  }
  h = (h + (h << 3)) >>> 0;
  h = (h ^ (h >>> 11)) >>> 0;
  h = (h + (h << 15)) >>> 0;
  return h >>> 0;
}

const TARGETS = new Set([
  '8c1c3948', '6b34fe60', '8f12d59c', 'e76cda01', 'a5341017', '1141d443', '112b5803',
  'f11f9fe5', '3588d43d', 'b8462278', '1bf8d88a', '7a51a424', 'd7cb96b5', '1b683f81',
  'c261c244', 'eb939e04', '4d0a80ab', 'fd1f33fa', '4363a460', 'b02a2016', '8342ef5b',
  '112c08e2', 'a3c8e512', 'ace30d6c', 'e2e6345e', 'ed198e18', '1b2bda37', 'caee6b0a',
  '136de0ae', '333bd514', '204a3c24', '81c34782', 'c88b583c', 'cc88f951', 'f536180b',
  'f201661a', '6fe4acbb', '3b763d08', '4aec077e', '615e837e', '9c7d4584', 'c44990e6',
  '3a6064da', '3d5a6716', '29b8d65c', 'f9ae08c1', 'b5374df3', 'acb7d548', 'e093af66',
  '3c30a629', 'cb0db478', 'e638e9dd', '2e4a3f2c', '40db3318', 'a28adf98', 'df2fa169',
  'dd86be4c', '0db758b2', '47b6d29d', 'a9666ef8', '55c189fe', 'f9713d90', 'fbb6b1ae',
  '3a90a545', '4f0176b6', '316ef516', 'e08766ba', '1423d321', 'f6642366', '1a2061ac',
  '9df3c1a2', '6e7eff8c', '18a3fb95', 'f1e7bcb2', '075cd1c2', '1ae538a0', '703f8c47',
  '449bfb43', 'f8c6acf3', 'e72b7dcd', '0a984ad6', '41c31003', 'e625f727', 'ff80866c',
  '8e4ca054', '6e681155', '8bbdfc6f', '4b940df7', '1d9f72ca', '925f27ee', '278dff92',
  '21a6e810', '5fdbb4a0', '06af81a1', 'dd537686', '0a5a01db', '8c3f693c', '26dc53f7',
  '3e52435a', '336b85d4', 'bfa89537', '3e8db8da', 'd1b9c932', '814396ba', 'afa35783',
  'c46921d4', '14054e56', 'a9d2a76e', '671dfd91', '90ca2d9c', '21a48e16', 'fae710c8',
  '91a715de', '92d08faf', 'f6c5b953', '53bb964a', '9ac36035', '4b6fbf61', '218f6616',
  '9d7325a4', 'c7fbada1', 'f1a2e99b', '525fbf2c', '7b0eb1b7', '7db4a7fa', '6eed84ff',
  '78c8f20f', '9c0c6288', '35a18d59', 'f11ead17', '9f76778b', '541e3249', 'e415fdb4',
  'ab1347a3', '74aecfec', '0459f938', '15d7cdac', '340e1bac', '0827a5ad', '36d2b958',
  'e02c21c0', '09afba4c', '6a61a56c', '913fd5e4', 'a36014b0', 'fa56b0d2', '0b994ec8',
  'd0698164', '95e5c725', 'b0b89380', 'd10b92fb', '9d7981dd', '36d60978', '64239635',
  'b735e4cc', '607f9b68', '5af09c6e', 'db7b5ba5', '84e172e6', 'b16403b2', 'b1d70014',
  '9c833fae', '1acdb89c', 'b791a304', '7fe79cee', 'e0da9a22', 'b7ab4813', '9c0e774c',
  'f2d39db9', '0d17e393', 'b83743f0', '87ab08cb', '074c2278', '3854ffe5'
]);

const WORDS = `
settings profile profiles settingsProfile profileSettings profileSettingsRoot root save saveData
saveGame game gameSettings gameplay gamePlay general common global world session runtime config
configuration options preferences user player character playerProfile account
audio sound audioSettings soundSettings video graphics graphicsSettings rendering render display
displaySettings screen screenSettings hud hudSettings interface ui uiSettings menu menus
camera cameras cameraSettings vehicle vehicles vehicleSettings control controls controlsSettings
input inputSettings controller gamepad accessibility audioBus audioBusSettings
version revision schema schemaVersion dataVersion profileVersion formatVersion
flags build flagsValue type kind mode state status value number count level amount range
vehicles cameraVehicle thirdPerson thirdPersonCamera playerCamera followCamera chaseCamera
aimCamera lookCamera cinematicCamera vehicleCamera drivingCamera idleCamera
look lookControls aim aimControls mouseKeyboard mouse Keyboard gamepadGamepad
weapons weapon weaponSettings combat gameplaySettings missions mission missionSettings
objectives objectiveHeists heists properties property items inventory
ambient occlusion bloom dof motionBlur filmGrain chromaticAberration vignette sharpness
exposure brightness contrast gamma hdr tonemapping dithering grain sharpen lensFlare
shadows shadow shadowQuality shadowMap shadowDistance reflection reflections ssr ssao gi
volumetrics fog volumetricQuality textureQuality anisotropy antiAliasing taa fxaa msaa
drawDistance lod grassDistance vegetationDensity particleDensity streaming textureBudget
resolution resolutionWidth resolutionHeight refreshRate fullscreen borderless windowed
aspect ultrawide widescreen frameRate fps vsync frameRateLimit dynamicResolution renderScale
master masterVolume music musicVolume sfx sfxVolume uiSfx uiSfxVolume voice voiceVolume
dialogue dialogueLevel ambient ambientVolume radio radioVolume weaponVolume engineVolume
footstep footstepVolume cinematic cinematicVolume commentary environment crowd
musicLevel sfxLevel radioStation radioOffset ducking priority bus category channel surround
spatial reverb duck mix volume mute loudness normalise normalize limiter compressor
fov fieldOfView cameraHeight cameraDistance cameraOffset cameraShake shake shakeAmount bob
pitch yaw roll smoothing damping follow distance height offset springArm collision lookahead
zoom zoomSpeed lookSpeed lookAcceleration lookSensitivity sensitivity deadzone deadZone
aimAcceleration aimMode aimAssist curve invert response zoomSpeed autoLevel ragdoll
aimHorizontalSensitivity aimVerticalSensitivity lookHorizontalSensitivity lookVerticalSensitivity
pedestrians pedDensity peds trafficDensity vehicleDensity vegetationDensity density drawDistance
hudElements hudToggles minimap radar compass health armour stamina ammo money wantedStars
weaponWheel vehicleInfo objectiveMarker waypointMarker moneyCounter healthBar
subtitles closedCaptions captions speaker speakerName fontSize textScale uiScale hudScale
damageNumbers hitmarker crosshair reticle reticleType reticleDisplayType reticleSize
mapMenu radarMode radarZoom radarSize radarOpacity hudOpacity hudScale
autoSave autosave saveInterval cloudSave cloudSync backup respawn checkpoint
temperature clock timeFormat dateFormat language locale unitSystem metric imperial
moneyStorySpeed storySpeed dialogueSpeed conversationSpeed skipCutscene cutscene autoSkip
coverScoreMode aimMode scoreMode difficulty crew_autoshop crewAutoshop autoshop
`.split(/\s+/).filter(Boolean);

const candidates = new Map();
function test(name) {
  const hash = joaat(name).toString(16).padStart(8, '0');
  if (!TARGETS.has(hash)) return;
  if (!candidates.has(hash)) candidates.set(hash, new Set());
  candidates.get(hash).add(name);
}

const cap = word => word[0].toUpperCase() + word.slice(1);

for (const word of WORDS) {
  test(word);
  test(cap(word));
}
for (const a of WORDS) {
  for (const b of WORDS) {
    test(a + cap(b));
    test(cap(a) + cap(b));
  }
}
for (const a of WORDS) {
  for (const b of WORDS) {
    for (const c of WORDS) {
      test(a + cap(b) + cap(c));
      test(cap(a) + cap(b) + cap(c));
    }
  }
}

const results = {};
for (const [hash, names] of [...candidates].sort()) {
  const list = [...names].sort((a, b) => a.length - b.length || a.localeCompare(b));
  results['$0x' + hash] = list.length === 1 ? list[0] : list;
}
fs.writeFileSync(path.join(here, 'resolved-structural.json'), JSON.stringify(results, null, 1));

const single = Object.entries(results).filter(([, value]) => typeof value === 'string');
const ambiguous = Object.entries(results).filter(([, value]) => Array.isArray(value));
console.log('single candidates: ' + single.length + ', ambiguous: ' + ambiguous.length + ', of ' + TARGETS.size + ' targets');
for (const [hash, value] of single) console.log('  $0x' + hash + '  ' + value);
console.log('\nambiguous:');
for (const [hash, value] of ambiguous) console.log('  $0x' + hash + '  ' + value.join(' | '));
