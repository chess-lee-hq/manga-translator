import { Pin, PinOff, Plus, Trash2 } from 'lucide-react';
import { MAX_CHARACTERS, type CharacterVoice } from '../lib/characterVoices';

interface VoiceTableProps {
  voices: CharacterVoice[];
  onChange: (voices: CharacterVoice[]) => void;
}

const COLUMNS = [
  ['name', '인물', '료 (검은 머리)', 'w-[24%]'],
  ['speech', '말투', '거친 반말, 어미 "~다고"', 'w-[34%]'],
  ['calls', '누구를 뭐라고 부르는지', '스승→영감, 미사키→야', ''],
] as const;

/** 인물별 말투표 편집. 손댄 줄은 자동으로 고정되어 AI가 노트를 갱신해도 바뀌지 않습니다. */
export function VoiceTable({ voices, onChange }: VoiceTableProps) {
  const update = (index: number, patch: Partial<CharacterVoice>) => onChange(voices.map((v, i) => (i === index ? { ...v, ...patch } : v)));

  return (
    <div className="border border-gray-200 rounded-lg">
      <div className="flex items-center justify-between px-3 py-2 bg-gray-50 border-b border-gray-200 rounded-t-lg">
        <span className="text-sm font-medium text-gray-700">
          인물별 말투표 <span className="text-xs font-normal text-gray-500">— 직접 고친 줄은 고정되어 AI가 바꾸지 않습니다</span>
        </span>
        <button
          onClick={() => onChange([...voices, { name: '', speech: '', calls: '', locked: true }])}
          disabled={voices.length >= MAX_CHARACTERS}
          title={voices.length >= MAX_CHARACTERS ? `최대 ${MAX_CHARACTERS}명까지` : '인물 추가'}
          className="flex items-center gap-1 text-xs text-teal-700 hover:underline disabled:opacity-40 shrink-0"
        >
          <Plus size={13} /> 인물 추가
        </button>
      </div>
      {voices.length === 0 ? (
        <p className="px-3 py-3 text-xs text-gray-400">아직 비어 있습니다. [AI로 다시 정리]를 누르거나 번역이 쌓이면 자동으로 채워지고, 직접 추가할 수도 있습니다.</p>
      ) : (
        <table className="w-full table-fixed text-xs">
          <thead>
            <tr className="text-left text-gray-500">
              {COLUMNS.map(([field, label, , width]) => <th key={field} className={`px-2 pt-2 pb-1 font-medium ${width}`}>{label}</th>)}
              <th className="w-14" />
            </tr>
          </thead>
          <tbody>
            {voices.map((voice, index) => (
              <tr key={index}>
                {COLUMNS.map(([field, label, placeholder]) => (
                  <td key={field} className="px-1 py-0.5">
                    <input
                      value={voice[field]}
                      onChange={e => update(index, { [field]: e.target.value, locked: true })}
                      placeholder={placeholder}
                      aria-label={`${index + 1}번째 ${label}`}
                      title={voice[field]}
                      className="w-full px-1.5 py-1 border border-gray-200 rounded text-gray-800 focus:outline-none focus:ring-1 focus:ring-teal-500"
                    />
                  </td>
                ))}
                <td className="whitespace-nowrap text-center">
                  <button
                    onClick={() => update(index, { locked: !voice.locked })}
                    title={voice.locked ? '고정됨 — 누르면 AI가 갱신할 수 있게 풉니다' : '고정하기 — AI가 바꾸지 않습니다'}
                    className={`p-1 ${voice.locked ? 'text-teal-600' : 'text-gray-300 hover:text-gray-500'}`}
                  >
                    {voice.locked ? <Pin size={13} /> : <PinOff size={13} />}
                  </button>
                  <button onClick={() => onChange(voices.filter((_, i) => i !== index))} title="이 인물 지우기" className="p-1 text-gray-300 hover:text-red-500">
                    <Trash2 size={13} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
