const DAY = 86400000;
const HALF_LIFE = 120;
const decayed = (value, age) => value * 2 ** (-Math.max(0, age) / HALF_LIFE);

/** Aggregate candidate availability observations by series-end day and feature key. */
export function buildSurvivalEvents(days, catalog) {
  const events = new Map();
  const championIds = Object.keys(catalog).map(Number);
  const addEvent = (day,key,survived) => {
    if (!events.has(day)) events.set(day,new Map());
    const daily = events.get(day), value = daily.get(key) || {n:0,survived:0};
    value.n++; value.survived += survived; daily.set(key,value);
  };
  for (const entries of days.values()) for (const {rows,trainDay} of entries) {
    const ownNext = new Map();
    for (let i=rows.length-1;i>=0;i--) {
      const row = rows[i];
      if (row.action_type !== 'pick') continue;
      const next = ownNext.get(row.acting_team_id);
      if (next) {
        const nextUnavailable = new Set(next.unavailable_champs);
        for (const champion of championIds) {
          if (row.unavailable_champs.includes(champion) || champion === row.champion_id) continue;
          const survived = Number(!nextUnavailable.has(champion));
          for (const key of [`global:${row.step_index}`,`champion:${champion}`,
            `champion-step:${champion}:${row.step_index}`,`champion-patch:${champion}:${row.patch}`,
            `champion-patch-side:${champion}:${row.patch}:${row.side}`]) addEvent(trainDay,key,survived);
        }
      }
      ownNext.set(row.acting_team_id,row);
    }
  }
  return events;
}

export class DraftSurvivalHistory {
  constructor(days,catalog) {
    this.events = buildSurvivalEvents(days,catalog);
    this.eventDays = [...this.events.keys()].sort();
    this.eventIndex = 0;
    this.counts = new Map();
    this.latestDay = null;
    this.catalog = catalog;
    this.championIds = Object.keys(catalog).map(Number);
    this.maxChampionId = Math.max(...this.championIds);
  }

  add(key,day,n,survived) {
    const previous = this.counts.get(key);
    const entry = {day,n:previous ? decayed(previous.n,day-previous.day) : 0,
      survive:previous ? decayed(previous.survive,day-previous.day) : 0,
      rawN:previous?.rawN || 0,rawSurvive:previous?.rawSurvive || 0};
    entry.n += n; entry.survive += survived; entry.rawN += n; entry.rawSurvive += survived;
    if (previous?.day === day) {
      previous.n += n; previous.survive += survived; previous.rawN += n; previous.rawSurvive += survived;
    } else this.counts.set(key,entry);
  }

  advanceBefore(day) {
    while (this.eventIndex < this.eventDays.length && this.eventDays[this.eventIndex] < day) {
      const eventDay = this.eventDays[this.eventIndex++];
      const stamp = Math.floor(Date.parse(`${eventDay}T00:00:00Z`)/DAY);
      for (const [key,value] of this.events.get(eventDay)) this.add(key,stamp,value.n,value.survived);
      this.events.delete(eventDay);
    }
    this.latestDay = day;
  }

  estimate(key,fallbackKey,day) {
    const at = this.counts.get(key);
    const n = at ? decayed(at.n,day-at.day) : 0;
    const survived = at ? decayed(at.survive,day-at.day) : 0;
    const fallback = this.counts.get(fallbackKey);
    const fallbackN = fallback ? decayed(fallback.n,day-fallback.day) : 0;
    const fallbackSurvived = fallback ? decayed(fallback.survive,day-fallback.day) : 0;
    const prior = (fallbackSurvived+2)/(fallbackN+4);
    return (survived+12*prior)/(n+12);
  }

  featuresForRow(row) {
    const day = Math.floor(Date.parse(`${row.date.slice(0,10)}T00:00:00Z`)/DAY);
    const result = new Float32Array(this.maxChampionId+1), blocked = new Set(row.unavailable_champs);
    for (const champion of this.championIds) {
      if (blocked.has(champion)) continue;
      if (row.action_type !== 'pick') continue;
      const step = row.step_index, patch = row.patch;
      const p1 = this.estimate(`champion:${champion}`,`global:${step}`,day);
      const p2 = this.estimate(`champion-step:${champion}:${step}`,`global:${step}`,day);
      const p3 = this.estimate(`champion-patch:${champion}:${patch}`,`champion:${champion}`,day);
      const p4 = this.estimate(`champion-patch-side:${champion}:${patch}:${row.side}`,`champion-patch:${champion}:${patch}`,day);
      result[champion] = 1-(0.4*p1+0.25*p2+0.15*p3+0.2*p4);
    }
    return result;
  }

  profiles() {
    const result = {};
    for (const champion of this.championIds) {
      const overall = this.counts.get(`champion:${champion}`);
      if (!overall) continue;
      const byStep = {};
      for (let step=0;step<20;step++) {
        const value = this.counts.get(`champion-step:${champion}:${step}`);
        if (value) byStep[step]={exposures:value.rawN,surviveRate:value.rawSurvive/value.rawN};
      }
      result[champion]={exposures:overall.rawN,surviveRate:overall.rawSurvive/overall.rawN,byStep};
    }
    return result;
  }
}
