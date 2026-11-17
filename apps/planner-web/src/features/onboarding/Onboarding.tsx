import type React from 'react';
import { useEffect, useRef, useState } from 'react';
import { getSetupReadiness } from './readiness.js';
import type { LivestockGroup, Setup, Step } from '../../app/types.js';
import { canContinueOnboarding, onboardingRequirement } from './validation.js';
import { formatGpsCoordinates, locateDevice, locationErrorMessage } from './location.js';

type MissingPrerequisite = ReturnType<typeof getSetupReadiness>['missing'][number];

const order: Step[] = ['people', 'farm', 'crops', 'season', 'places', 'finish'];
export function Onboard({
  value,
  change,
  step,
  setStep,
  finish,
  busy,
  saveError,
}: {
  value: Setup;
  change: (v: Setup) => void;
  step: Step;
  setStep: (s: Step) => void;
  finish: () => void;
  busy: boolean;
  saveError?: string;
}) {
  const [locating, setLocating] = useState(false);
  const [locationMessage, setLocationMessage] = useState('');
  const [locationFailed, setLocationFailed] = useState(false);
  const latestValue = useRef(value);
  useEffect(() => {
    latestValue.current = value;
  }, [value]);
  const i = order.indexOf(step),
    next = () => setStep(order[i + 1]),
    back = () => setStep(order[i - 1]),
    canContinue = canContinueOnboarding(step, value);
  return (
    <div className="onboard">
      <aside>
        <div className="brand">
          MUNDA<small>FARM SETUP</small>
        </div>
        <ol>
          {order.map((s, n) => (
            <li key={s} className={s === step ? 'active' : n < i ? 'done' : ''}>
              {cap(s)}
            </li>
          ))}
        </ol>
      </aside>
      <main>
        <div className="progress">
          <i style={{ width: `${((i + 1) / 6) * 100}%` }} />
        </div>
        {step === 'people' && (
          <Page
            eye="Required · 1 of 6"
            title="Who is working together?"
            intro="Munda needs to know who plans, carries out and reviews each task."
          >
            <div className="cols">
              <Box label="Planner / reviewer" help="Plans tasks and reviews work from the farm.">
                  <input
                  required
                  placeholder="Planner name"
                  value={value.planner}
                  onChange={(e) => change({ ...value, planner: e.target.value })}
                />
              </Box>
              <Box label="Operator" help="Carries out tasks and records work in the field.">
                <input
                  required
                  placeholder="Operator name"
                  value={value.operator}
                  onChange={(e) => change({ ...value, operator: e.target.value })}
                />
                <label className="box-subfield">
                  <b>Operator language</b>
                  <select
                    value={value.operatorLanguage}
                    onChange={(e) => change({ ...value, operatorLanguage: e.target.value })}
                  >
                    <option>Chichewa</option>
                    <option>English</option>
                  </select>
                </label>
              </Box>
            </div>
            <Note title="How they work together">
              The Planner creates the work. The Operator carries it out. The Planner reviews what
              was recorded.
            </Note>
          </Page>
        )}
        {step === 'farm' && (
          <Page
            eye="Required · 2 of 6"
            title={value.farm ? `Tell us about ${value.farm}` : 'Tell us about the farm'}
            intro="Location, water access and today’s date help keep plans relevant."
          >
            <div className="cols farm-basics-grid">
              <div className="farm-basics-field">
                <Field label="Farm name">
                  <p className="field-hint">Use the name your team already knows.</p>
                  <input
                    required
                    placeholder="e.g. Lindeni Farm"
                    value={value.farm}
                    onChange={(e) => change({ ...value, farm: e.target.value })}
                  />
                </Field>
              </div>
              <div className="field-group farm-basics-field">
                <Field label="Farm location">
                  <p className="field-hint">
                    Used for relevant weather and local context.
                  </p>
                <input
                    required={!value.useLocation}
                    placeholder="e.g. Mchinji, Central Region"
                    value={value.location}
                    onChange={(e) => {
                      setLocationMessage('');
                      setLocationFailed(false);
                      change({ ...value, location: e.target.value, useLocation: false });
                    }}
                  />
                  <div className="location-assist">
                    <label className="location-option">
                      <input
                        type="checkbox"
                        checked={value.useLocation || locating}
                        disabled={locating}
                        onChange={async (e) => {
                          if (!e.target.checked) {
                            change({ ...value, useLocation: false });
                            setLocationMessage('');
                            setLocationFailed(false);
                            return;
                          }
                          if (!navigator.geolocation) {
                            setLocationFailed(true);
                            setLocationMessage(
                              'Location is not available on this device. Enter the farm location manually.',
                            );
                            return;
                          }
                          setLocating(true);
                          setLocationFailed(false);
                          setLocationMessage('Finding the current location…');
                          try {
                            const { coords } = await locateDevice(navigator.geolocation, () =>
                              setLocationMessage('Trying a more precise location…'),
                            );
                            change({
                              ...latestValue.current,
                              location: formatGpsCoordinates(coords.latitude, coords.longitude),
                              useLocation: true,
                            });
                            setLocationMessage('Current location added as GPS coordinates.');
                          } catch (error) {
                            change({ ...latestValue.current, useLocation: false });
                            setLocationFailed(true);
                            setLocationMessage(
                              locationErrorMessage(error as Pick<GeolocationPositionError, 'code'>),
                            );
                          } finally {
                            setLocating(false);
                          }
                        }}
                      />
                      <span className="location-option-icon" aria-hidden="true">
                        ⌖
                      </span>
                      <span className="location-option-copy">
                        <b>{locating ? 'Finding your location…' : 'Use this device’s location'}</b>
                        <small>
                          {locating
                            ? 'This usually takes a few seconds.'
                            : 'Add GPS coordinates automatically'}
                        </small>
                      </span>
                      <span className="location-option-control" aria-hidden="true" />
                    </label>
                    {locationMessage && (
                      <div
                        className={
                          locationFailed ? 'location-status error' : 'location-status success'
                        }
                        role={locationFailed ? 'alert' : 'status'}
                      >
                        <span className="location-status-icon" aria-hidden="true">
                          {locationFailed ? '!' : '✓'}
                        </span>
                        <span>
                          <b>
                            {locationFailed ? 'We couldn’t find your location' : 'Location update'}
                          </b>
                          <small>{locationMessage}</small>
                        </span>
                      </div>
                    )}
                  </div>
                </Field>
              </div>
            </div>
            <Field label="Water sources · select all that apply">
              <div className="chips">
                {['Rain-fed', 'Manual', 'Manual pump', 'Diesel pump', 'Solar pump', 'Other'].map(
                  (w) => (
                    <button
                      key={w}
                      className={value.water.includes(w) ? 'selected' : ''}
                      onClick={() =>
                        change({
                          ...value,
                          water: value.water.includes(w)
                            ? value.water.filter((x) => x !== w)
                            : [...value.water, w],
                        })
                      }
                    >
                      {w}
                    </button>
                  ),
                )}
              </div>
            </Field>
            <Field label="Today">
              <input
                type="date"
                value={value.date}
                onChange={(e) => change({ ...value, date: e.target.value })}
              />
            </Field>
          </Page>
        )}
        {step === 'crops' && (
          <Page
            eye="Optional · 3 of 6"
            title="Farm production"
            intro="Set up the crops and livestock Munda will help you plan for."
          >
            <FarmProduction value={value} change={change} />
          </Page>
        )}
        {step === 'season' && (
          <Page
            eye="Optional · 4 of 6"
            title="What matters this season?"
            intro="Describe the outcome you want for the farm."
          >
            <Field label="Seasonal direction">
              <textarea
                value={value.goal}
                onChange={(e) => change({ ...value, goal: e.target.value })}
                placeholder="e.g. Establish the main crops across the prepared fields"
              />
            </Field>
            <Note title="Suggested direction">Prepare for the next planting window</Note>
          </Page>
        )}
        {step === 'places' && (
          <Page
            eye="Optional · 5 of 6"
            title="Name places on the farm"
            intro="Use the field, block and place names people already use locally."
          >
            <Field label="Field, block or place name">
              {value.places.map((place, index) => (
                <input
                  key={index}
                  value={place}
                  onChange={(e) =>
                    change({
                      ...value,
                      places: value.places.map((item, itemIndex) =>
                        itemIndex === index ? e.target.value : item,
                      ),
                    })
                  }
                  placeholder="e.g. Lower field or North block"
                />
              ))}
              {!value.places.length && (
                <input
                  value=""
                  onChange={(e) => change({ ...value, places: [e.target.value] })}
                  placeholder="e.g. Lower field or North block"
                />
              )}
              <button
                type="button"
                className="text"
                onClick={() => change({ ...value, places: [...value.places, ''] })}
              >
                ＋ Add another place
              </button>
            </Field>
            <div className="cols">
              <Note title="Connect tasks to places">
                Markers connect tasks with actual places on the farm, so the Operator knows where to
                work.
              </Note>
            </div>
          </Page>
        )}
        {step === 'finish' &&
          (() => {
            const readiness = getSetupReadiness(value);
            return (
              <Page
                eye="6 of 6 · Finish"
                title={readiness.ready ? 'Ready to plan' : 'Setup needs attention'}
                intro={
                  readiness.ready
                    ? `${value.farm} has the context needed for its first tasks.`
                    : 'You can enter the dashboard, but task planning needs more farm context.'
                }
              >
                <div className="cols">
                  <Summary label="People" value={`${value.planner} · ${value.operator}`} />
                  <Summary label="Farm" value={value.farm} />
                </div>
                {readiness.ready ? (
                  <Note title="Ready to plan">
                    A crop, season direction and place have been added.
                  </Note>
                ) : (
                  <MissingSetup missing={readiness.missing} />
                )}
              </Page>
            );
          })()}
        <footer>
          {i > 0 && (
            <button className="secondary" onClick={back}>
              Back
            </button>
          )}
          {i >= 2 && i < 5 && (
            <button className="text push" onClick={next}>
              Do this later
            </button>
          )}
          {!canContinue && onboardingRequirement(step) && (
            <span className="footer-validation" role="status">
              {onboardingRequirement(step)}
            </span>
          )}
          {saveError && (
            <span className="footer-validation" role="alert">
              {saveError}
            </span>
          )}
          <button
            className="primary"
            disabled={busy || !canContinue}
            onClick={step === 'finish' ? finish : next}
          >
            {busy
              ? 'Saving…'
              : step === 'finish'
                ? 'Enter planner dashboard'
                : i >= 2
                  ? 'Save & continue'
                  : 'Continue'}
          </button>
        </footer>
      </main>
    </div>
  );
}
function FarmProduction({ value, change }: { value: Setup; change: (v: Setup) => void }) {
  const crops = value.crops.length ? value.crops : [{ name: '', variety: '', place: '' }];
  const setCrop = (index: number, patch: Partial<(typeof crops)[number]>) =>
    change({
      ...value,
      crops: crops.map((crop, cropIndex) => (cropIndex === index ? { ...crop, ...patch } : crop)),
    });
  const livestock = value.livestock || [];
  const groups = livestock.length
    ? livestock.map((group) => ({
        ...group,
        place: group.place ?? '',
        count: group.count ?? null,
        countState: group.countState ?? ('unknown' as const),
      }))
    : [{ type: '', identifier: '', place: '', count: null, countState: 'unknown' as const }];
  const setGroup = (index: number, patch: Partial<LivestockGroup>) =>
    change({
      ...value,
      livestock: groups.map((group, groupIndex) =>
        groupIndex === index ? { ...group, ...patch } : group,
      ),
    });
  return (
    <div className="production-grid">
      <section className="production-card">
        <p className="eyebrow">Crops</p>
        <h2>{crops.some((crop) => crop.name) ? 'Crops' : 'Add a crop'}</h2>
        <p className="card-copy">
          Add what may be grown. Variety, brand or seed identifiers help Munda give relevant
          suggestions.
        </p>
        {crops.map((crop, index) => (
          <div key={index}>
            <Field label={`Crop${index ? ` ${index + 1}` : ''}`}>
              <input
                placeholder="e.g. Pigeon peas, maize or cassava"
                value={crop.name}
                onChange={(e) => setCrop(index, { name: e.target.value })}
              />
            </Field>
            <Field label="Variety, brand or seed identifier">
              <input
                placeholder="Optional · copy what is shown on the seed pack"
                value={crop.variety}
                onChange={(e) => setCrop(index, { variety: e.target.value })}
              />
            </Field>
          </div>
        ))}
        <button
          type="button"
          className="text"
          onClick={() =>
            change({
              ...value,
              crops: [...crops, { name: '', variety: '', place: '' }],
            })
          }
        >
          ＋ Add another crop
        </button>
      </section>
      <section className="production-card">
        <p className="eyebrow">Livestock</p>
        <h2>{groups.some((group) => group.type) ? 'Livestock groups' : 'Add livestock'}</h2>
        <p className="card-copy">Create an animal group for planning tasks and recording work.</p>
        {groups.map((group, index) => (
          <div key={index}>
            <Field label={`Animal type${index ? ` ${index + 1}` : ''}`}>
              <input
                placeholder="e.g. Pigs, chickens or goats"
                value={group.type}
                onChange={(e) => setGroup(index, { type: e.target.value })}
              />
            </Field>
            <Field label="Breed, name or identifier">
              <input
                placeholder="Optional"
                value={group.identifier}
                onChange={(e) => setGroup(index, { identifier: e.target.value })}
              />
            </Field>
            <Field label="Number of animals">
              <input
                type="number"
                min="0"
                placeholder="Optional"
                value={group.count ?? ''}
                onChange={(e) =>
                  setGroup(index, {
                    count: e.target.value === '' ? null : Number(e.target.value),
                    countState: e.target.value === '' ? 'unknown' : 'confirmed',
                  })
                }
              />
            </Field>
          </div>
        ))}
        <button
          type="button"
          className="text"
          onClick={() =>
            change({
              ...value,
              livestock: [
                ...groups,
                { type: '', identifier: '', place: '', count: null, countState: 'unknown' },
              ],
            })
          }
        >
          ＋ Add another animal group
        </button>
      </section>
    </div>
  );
}
function Page({
  eye,
  title,
  intro,
  children,
}: {
  eye: string;
  title: string;
  intro: string;
  children: React.ReactNode;
}) {
  return (
    <section className="page">
      <p className="eyebrow">{eye}</p>
      <h1>{title}</h1>
      <p className="lead">{intro}</p>
      {children}
    </section>
  );
}
export function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="field">
      <b>{label}</b>
      {children}
    </label>
  );
}
function Box({
  label,
  help,
  children,
}: {
  label: string;
  help: string;
  children: React.ReactNode;
}) {
  return (
    <div className="box">
      <Field label={label}>{children}</Field>
      <p>{help}</p>
    </div>
  );
}
function Note({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="note">
      <b>{title}</b>
      <span>{children}</span>
    </div>
  );
}
export function Summary({ label, value }: { label: string; value: string }) {
  return (
    <div className="summary">
      <small>{label}</small>
      <b>{value}</b>
    </div>
  );
}
function MissingSetup({ missing }: { missing: MissingPrerequisite[] }) {
  return (
    <div className="setup-missing">
      <b>Complete setup before planning tasks</b>
      <span>Still needed: {missing.join(', ')}.</span>
    </div>
  );
}

export function ReadinessStatus({
  ready,
  missing,
  dismissed,
  dismiss,
}: {
  ready: boolean;
  missing: MissingPrerequisite[];
  dismissed: boolean;
  dismiss: () => void;
}) {
  if (dismissed) {
    return null;
  }
  return ready ? (
    <div className="readiness ready">
      <span>✓</span>
      <div>
        <b>Ready to plan</b>
        <small>Crop, season direction and place are set up.</small>
      </div>
      <button
        type="button"
        className="close-btn "
        onClick={dismiss}
        aria-label="Dismiss readiness status"
      >
        ×
      </button>
    </div>
  ) : (
    <div className="readiness incomplete">
      <span>!</span>
      <div>
        <b>Farm setup is incomplete</b>
        <small>Add {missing.join(', ')} before creating tasks.</small>
      </div>
      <button
        type="button"
        className="close-btn "
        onClick={dismiss}
        aria-label="Dismiss readiness status"
      >
        ×
      </button>
    </div>
  );
}

function cap(value: string) {
  return value[0].toUpperCase() + value.slice(1);
}
