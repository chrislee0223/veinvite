'use client';

import { useRef, useState } from 'react';

import { GameIcon } from './GameUi';
import type { BallotApp } from '@/lib/vebetter/ballot';
import { MAX_VOTE_APPS } from '@/lib/vebetter/voteClause';

const SEARCH_FROM = 8;

/** Every app of the round. Any of them can be ticked or unticked, VeInvite included. */
export function AppPicker({ apps, chosen, disabled, find, labelledBy, onChange }: {
  apps: readonly BallotApp[];
  chosen: readonly string[];
  disabled: boolean;
  find: string;
  labelledBy: string;
  onChange: (chosen: string[]) => void;
}) {
  const [search, setSearch] = useState('');
  const listRef = useRef<HTMLUListElement>(null);
  const wanted = search.trim().toLocaleLowerCase();
  const shown = wanted ? apps.filter(({ name }) => name.toLocaleLowerCase().includes(wanted)) : apps;

  const toggle = (id: string) => {
    if (chosen.includes(id)) onChange(chosen.filter((other) => other !== id));
    else if (chosen.length < MAX_VOTE_APPS) onChange([...chosen, id]);
  };

  return (
    <div className="gx-picker">
      {apps.length > SEARCH_FROM ? (
        <input
          type="search"
          value={search}
          placeholder={find}
          aria-label={find}
          autoComplete="off"
          onChange={(event) => {
            setSearch(event.target.value);
            listRef.current?.scrollTo({ top: 0 });
          }}
        />
      ) : null}
      <ul ref={listRef} aria-labelledby={labelledBy}>
        {shown.map(({ id, name }) => {
          const on = chosen.includes(id);
          return (
            <li key={id}>
              <label className={on ? 'on' : undefined}>
                <input type="checkbox" checked={on} disabled={disabled} onChange={() => toggle(id)} />
                <bdi>{name}</bdi>
                <i aria-hidden="true">{on ? <GameIcon name="check" size={17} weight={3.4} /> : null}</i>
              </label>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
