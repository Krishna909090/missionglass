import { Ago } from '../ui';
import type { CrewMember } from './crew';
import { ROOMS } from './departments';
import { LookBadge } from './LookBadge';
import { Portrait } from './Portrait';

/** The office without a picture: the same agents and the same states, room by room. */
export function CrewList({
  members,
  selected,
  onSelect,
}: {
  members: CrewMember[];
  selected: string | null;
  onSelect: (id: string) => void;
}) {
  return (
    <div className="crew-list">
      {ROOMS.map((room) => {
        const here = members.filter((m) => m.assignment.room === room.id);
        return (
          here.length > 0 && (
            <section key={room.id} aria-label={room.name}>
              <h2 className="group-title">
                {room.name} <span>{here.length}</span>
              </h2>
              <ul>
                {here.map((m) => (
                  <li key={m.id}>
                    <button
                      type="button"
                      aria-pressed={m.id === selected}
                      onClick={() => onSelect(m.id)}
                    >
                      <Portrait member={m} size={34} />
                      <span className="who">
                        <strong>{m.name}</strong>
                        <small>{m.role}</small>
                      </span>
                      <LookBadge look={m.look} />
                      <span className="what">{m.look !== 'absent' && m.activity}</span>
                      <span className="when">{m.lastEventAt && <Ago at={m.lastEventAt} />}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )
        );
      })}
    </div>
  );
}
