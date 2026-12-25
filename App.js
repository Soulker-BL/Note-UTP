import { useEffect, useState } from 'react';
import { Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import * as Haptics from 'expo-haptics';
import { Ionicons } from '@expo/vector-icons';
import ExpoPicker from '@expo/ui/community/datetime-picker';

const RED = '#D0102F', INK = '#141416', WHITE = '#FFF', GRAY = '#77777F', BG = '#F6F6F8', SOFT = '#FDECEF';
const DAYS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const TYPES = ['Práctica', 'Parcial', 'Final', 'Proyecto', 'Exposición', 'Otro'];
const KEY = 'horario-utp-v1';
const EMPTY = { courses: [], tasks: [], exams: [], notes: [], start: '', lead: 30, dayBefore: true, alerts: true };
const NAMES = { courses: 'curso', tasks: 'tarea', exams: 'examen', notes: 'nota' };

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const parseDate = (v) => {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(v || '');
  if (!m) return null;
  const d = new Date(+m[3], m[2] - 1, +m[1]);
  return d.getDate() === +m[1] && d.getMonth() === m[2] - 1 ? d : null;
};
const time = (v) => (/^\d{2}:\d{2}$/.test(v || '') ? v : null);
const tap = () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
const mins = (t) => +t.slice(0, 2) * 60 + +t.slice(3);
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const monday = (d) => addDays(d, -((d.getDay() + 6) % 7));
const fmt = (d) => `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`;
const at = (d, t) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), +t.slice(0, 2), +t.slice(3));
const dueDate = (kind, x, start) => {
  if (kind === 'tasks') return parseDate(x.date);
  const s = parseDate(start);
  return s && addDays(monday(s), (x.week - 1) * 7 + x.day);
};
// Convierte los datos de la versión anterior
const migrate = (d) => {
  const courses = d.courses.map((c) => c.sessions ? c : { id: c.id, name: c.name, sessions: [{ day: c.day, from: c.from, to: c.to, room: c.room }] });
  const link = (x) => x.courseId ? x : { ...x, courseId: courses.find((c) => c.name === x.course)?.id };
  return { ...d, lead: Number(d.lead), courses, tasks: d.tasks.map(link), exams: d.exams.map(link) };
};

async function schedule(data) {
  await Notifications.cancelAllScheduledNotificationsAsync();
  if (!data.alerts) return;
  // Expo re-exports this enum through export *, which eslint cannot resolve.
  // eslint-disable-next-line import/namespace
  if (Platform.OS === 'android') await Notifications.setNotificationChannelAsync('clases', { name: 'Clases y pendientes', importance: Notifications.AndroidImportance.HIGH });
  if (!(await Notifications.requestPermissionsAsync()).granted) return;
  const { WEEKLY, DATE } = Notifications.SchedulableTriggerInputTypes;
  const send = (title, body, trigger) => Notifications.scheduleNotificationAsync({ content: { title, body }, trigger: { ...trigger, channelId: 'clases' } });
  for (const c of data.courses) for (const x of c.sessions) {
    const t = (x.day * 1440 + mins(x.from) - data.lead + 10080) % 10080;
    await send(c.name, `Clase a las ${x.from} ${x.room || ''}`, { type: WEEKLY, weekday: ((Math.floor(t / 1440) + 1) % 7) + 1, hour: Math.floor((t % 1440) / 60), minute: t % 60 });
  }
  const list = [];
  for (const kind of ['tasks', 'exams']) for (const x of data[kind]) {
    const d = dueDate(kind, x, data.start);
    if (!d || x.done) continue;
    const when = at(d, x.from);
    const course = data.courses.find((c) => c.id === x.courseId)?.name || '';
    for (const before of data.dayBefore ? [1440, data.lead] : [data.lead]) {
      const date = new Date(when - before * 60000);
      if (date > new Date()) list.push({ date, title: kind === 'tasks' ? `Entrega: ${x.name}` : `${x.type}: ${course}`, body: `${fmt(when)} a las ${x.from}` });
    }
  }
  for (const n of list.sort((a, b) => a.date - b.date).slice(0, 40)) await send(n.title, n.body, { type: DATE, date: n.date });
}
let queue = Promise.resolve();
const reschedule = (d) => { queue = queue.then(() => schedule(d)).catch(console.warn); };

const Btn = ({ label, onPress, ghost, icon }) => (
  <Pressable onPress={onPress} style={({ pressed }) => [s.btn, ghost && { backgroundColor: SOFT }, pressed && { opacity: 0.7 }]}>
    {icon && <Ionicons name={icon} size={20} color={WHITE} />}
    <Text style={[s.btnText, ghost && { color: RED }]}>{label}</Text>
  </Pressable>
);
const Chips = ({ options, isOn, onPick }) => (
  <View style={s.chips}>
    {options.map(([v, label]) => (
      <Pressable key={String(v)} onPress={() => onPick(v)} style={[s.chip, isOn(v) && s.chipOn]}>
        <Text style={{ color: isOn(v) ? WHITE : INK, fontWeight: '600' }}>{label}</Text>
      </Pressable>
    ))}
  </View>
);
const Field = ({ label, ...p }) => (
  <View>
    <Text style={s.label}>{label}</Text>
    <TextInput style={s.input} placeholderTextColor="#AAA" {...p} />
  </View>
);
const Picker = ({ label, mode = 'time', value, onChange }) => {
  const [show, setShow] = useState(false);
  const current = new Date();
  current.setHours(12, 0, 0, 0);
  if (mode === 'date' && parseDate(value)) current.setTime(at(parseDate(value), '12:00').getTime());
  if (mode === 'time' && time(value)) current.setHours(+value.slice(0, 2), +value.slice(3));
  const pick = (_, d) => {
    setShow(false);
    if (mode === 'time') return onChange(d.toTimeString().slice(0, 5));
    // El calendario de Android puede devolver medianoche UTC
    const utc = d.getUTCHours() === 0 && d.getUTCMinutes() === 0;
    onChange(utc ? `${d.getUTCDate()}/${d.getUTCMonth() + 1}/${d.getUTCFullYear()}` : fmt(d));
  };
  return (
    <View>
      <Text style={s.label}>{label}</Text>
      <Pressable onPress={() => setShow(true)} style={[s.input, s.picker]}>
        <Text style={{ fontSize: 16, color: value ? INK : GRAY }}>{value || 'Elegir'}</Text>
        <Ionicons name={mode === 'time' ? 'time-outline' : 'calendar-outline'} size={22} color={RED} />
      </Pressable>
      {show && <ExpoPicker value={current} mode={mode} is24Hour presentation="dialog" accentColor={RED} onValueChange={pick} onDismiss={() => setShow(false)} />}
    </View>
  );
};
// Ventana propia: confirmaciones, avisos y menú inferior
const Sheet = ({ visible, onClose, title, children }) => (
  <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
    <Pressable style={s.shade} onPress={onClose}>
      <Pressable style={s.sheet}>
        <View style={s.grip} />
        <Text style={s.h2}>{title}</Text>
        {children}
      </Pressable>
    </Pressable>
  </Modal>
);

function Main() {
  const [data, setData] = useState(null);
  const [tab, setTab] = useState('Inicio');
  const [day, setDay] = useState((new Date().getDay() + 6) % 7);
  const [week, setWeek] = useState(0);
  const [form, setForm] = useState(null);
  const [menu, setMenu] = useState(false);
  const [dialog, setDialog] = useState(null);

  useEffect(() => {
    AsyncStorage.getItem(KEY)
      .then((raw) => { const d = raw ? migrate({ ...EMPTY, ...JSON.parse(raw) }) : EMPTY; setData(d); reschedule(d); })
      .catch(() => setDialog({ title: 'No se pudieron leer tus datos', text: 'Cierra la app y vuelve a abrirla.' }));
  }, []);

  const dialogView = (
    <Sheet visible={!!dialog} title={dialog?.title} onClose={() => setDialog(null)}>
      <Text style={s.sub}>{dialog?.text}</Text>
      {dialog?.ok && <Btn label={dialog.okLabel} onPress={() => { dialog.ok(); setDialog(null); }} />}
      <Btn ghost label={dialog?.ok ? 'Cancelar' : 'Entendido'} onPress={() => setDialog(null)} />
    </Sheet>
  );
  if (!data) return dialogView;

  const save = (next, updateAlerts = true) => {
    setData(next);
    AsyncStorage.setItem(KEY, JSON.stringify(next)).catch(() => setDialog({ title: 'No se pudo guardar', text: 'Inténtalo otra vez.' }));
    if (updateAlerts) reschedule(next);
  };
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));
  const setSession = (i, k, v) => set('sessions')(form.sessions.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  const courseName = (id) => data.courses.find((c) => c.id === id)?.name || 'Sin curso';

  const open = (kind) => {
    setMenu(false);
    if (kind !== 'courses' && kind !== 'notes' && !data.courses.length) return setDialog({ title: 'Primero registra un curso', text: 'Así podrás elegirlo con un toque.', okLabel: 'Crear curso', ok: () => open('courses') });
    const base = { kind, courseId: data.courses[0]?.id };
    if (kind === 'courses') setForm({ kind, sessions: [{ day: 0, from: '', to: '' }] });
    if (kind === 'notes') setForm({ kind, name: '', text: '' });
    if (kind === 'tasks') setForm({ ...base, date: fmt(new Date()), from: '23:59' });
    if (kind === 'exams') setForm({ ...base, type: 'Parcial', weeks: [5], day: 0, from: '' });
  };

  const submit = () => {
    const f = { ...form, id: form.id || uid() };
    const fail = (text) => setDialog({ title: 'Revisa los datos', text });
    if (f.kind === 'notes') {
      if (!f.name?.trim() || !f.text?.trim()) return fail('Escribe un título y el contenido de la nota.');
      const note = { ...f, name: f.name.trim(), text: f.text.trim(), updated: Date.now() };
      save({ ...data, notes: [...data.notes.filter((n) => n.id !== f.id), note] }, false);
      tap();
      setForm(null);
      setTab('Tareas');
      return;
    }
    let items = [f];
    if (f.kind === 'courses') {
      if (!f.name?.trim() || !f.section?.trim()) return fail('Falta el nombre o la sección.');
      f.sessions = f.sessions.map((x) => ({ ...x, from: time(x.from), to: time(x.to) }));
      if (!f.sessions.length || f.sessions.some((x) => !x.from || !x.to || mins(x.to) <= mins(x.from))) return fail('Cada clase necesita una hora de inicio y una de fin posterior. Ejemplo: 13:45 a 15:15.');
    } else {
      f.from = time(f.from);
      if (!f.from) return fail('Escribe la hora, por ejemplo 13:45.');
      if (f.kind === 'tasks' && (!f.name?.trim() || !parseDate(f.date))) return fail('Falta el título o la fecha (día/mes/año).');
      if (f.kind === 'exams') {
        if (!f.weeks.length) return fail('Elige al menos una semana.');
        if (f.start !== undefined && !parseDate(f.start)) return fail('Escribe el lunes de la semana 1 (día/mes/año).');
        items = f.weeks.map((w, i) => ({ ...f, id: i ? uid() : f.id, week: w, weeks: [w] }));
      }
    }
    save({ ...data, start: f.start ?? data.start, [f.kind]: [...data[f.kind].filter((x) => x.id !== f.id), ...items] });
    tap();
    setForm(null);
    setTab({ courses: 'Cursos', tasks: 'Tareas', exams: 'Exámenes' }[f.kind]);
  };

  const remove = () => setDialog({
    title: `¿Eliminar ${NAMES[form.kind]}?`, okLabel: 'Sí, eliminar',
    text: form.kind === 'courses' ? 'También se borrarán sus tareas y exámenes.' : 'No se puede deshacer.',
    ok: () => {
      const next = { ...data, [form.kind]: data[form.kind].filter((x) => x.id !== form.id) };
      if (form.kind === 'courses') for (const k of ['tasks', 'exams']) next[k] = data[k].filter((x) => x.courseId !== form.id);
      save(next, form.kind !== 'notes'); setForm(null);
    },
  });

  const Card = ({ kind, item, title, sub, tag, onCheck }) => (
    <Pressable onPress={() => setForm({ ...item, kind })} style={({ pressed }) => [s.card, pressed && { transform: [{ scale: 0.98 }] }]}>
      {onCheck ? (
        <Pressable onPress={onCheck} hitSlop={10} style={[s.check, item.done && { backgroundColor: RED }]}><Text style={s.btnText}>{item.done ? '✓' : ''}</Text></Pressable>
      ) : <View style={s.bar} />}
      <View style={{ flex: 1 }}>
        <Text style={[s.title, item.done && { textDecorationLine: 'line-through', color: GRAY }]}>{title}</Text>
        <Text style={s.sub}>{sub}</Text>
      </View>
      {!!tag && <Text style={s.tag}>{tag}</Text>}
    </Pressable>
  );
  const taskCard = (t) => <Card key={t.id} kind="tasks" item={t} title={t.name} sub={`${courseName(t.courseId)}\n${t.date}, ${t.from}`} onCheck={() => (tap(), save({ ...data, tasks: data.tasks.map((x) => (x.id === t.id ? { ...x, done: !x.done } : x)) }))} />;
  const examCard = (e) => {
    const d = dueDate('exams', e, data.start);
    return <Card key={e.id} kind="exams" item={e} title={courseName(e.courseId)} sub={`${e.type}\n${d ? fmt(d) : DAYS[e.day]}, ${e.from}`} tag={`Sem ${e.week}`} />;
  };
  const empty = (text, kind) => <View style={s.empty}><Text style={s.sub}>{text}</Text>{kind && <Btn label={`Agregar ${NAMES[kind]}`} onPress={() => open(kind)} />}</View>;

  const weekStart = addDays(monday(new Date()), week * 7);
  const selected = addDays(weekStart, day);
  const first = parseDate(data.start);
  const weekNo = first ? Math.round((weekStart - monday(first)) / 604800000) + 1 : 0;
  const pending = data.tasks.filter((t) => !t.done);

  let body;
  if (tab === 'Inicio') {
    const rows = [
      ...data.courses.flatMap((c) => c.sessions.map((x, i) => ({ c, x, i }))).filter((r) => r.x.day === day).sort((a, b) => mins(a.x.from) - mins(b.x.from))
        .map(({ c, x, i }) => <Card key={c.id + i} kind="courses" item={c} title={c.name} sub={`${x.from} a ${x.to}\nSección ${c.section || '-'}  ${x.room || ''}`} />),
      ...data.tasks.filter((t) => t.date && fmt(parseDate(t.date)) === fmt(selected)).map(taskCard),
      ...data.exams.filter((e) => e.week === weekNo && e.day === day).map(examCard),
    ];
    body = (
      <>
        <View style={s.hero}>
          <Text style={s.heroNum}>{pending.length}</Text>
          <Text style={s.heroText}>{pending.length === 1 ? 'tarea pendiente' : 'tareas pendientes'}{'\n'}{data.exams.length} exámenes registrados</Text>
        </View>
        <View style={s.between}>
          <Text onPress={() => setWeek(week - 1)} style={s.arrow}>‹</Text>
          <Text onPress={() => setWeek(0)} style={s.title}>{weekNo >= 1 && weekNo <= 18 ? `Semana ${weekNo}` : `Semana del ${fmt(weekStart)}`}</Text>
          <Text onPress={() => setWeek(week + 1)} style={s.arrow}>›</Text>
        </View>
        <View style={s.between}>
          {DAYS.map((d, i) => (
            <Pressable key={d} onPress={() => setDay(i)} style={[s.dayBox, day === i && s.chipOn]}>
              <Text style={{ fontSize: 11, color: day === i ? WHITE : GRAY }}>{d}</Text>
              <Text style={[s.title, day === i && { color: WHITE }]}>{addDays(weekStart, i).getDate()}</Text>
            </Pressable>
          ))}
        </View>
        <Text style={s.label}>Agenda del día</Text>
        {rows.length ? rows : empty('Día libre. Nada programado.')}
      </>
    );
  }
  if (tab === 'Cursos') body = data.courses.length ? data.courses.map((c) => (
    <Card key={c.id} kind="courses" item={c} title={c.name} tag={c.section && `Sec. ${c.section}`} sub={[c.teacher, ...c.sessions.map((x) => `${DAYS[x.day]} ${x.from} a ${x.to}`)].filter(Boolean).join('\n')} />
  )) : empty('Aún no tienes cursos.', 'courses');
  if (tab === 'Tareas') body = (
    <>
      {data.tasks.length
        ? [...data.tasks].sort((a, b) => !!a.done - !!b.done || at(parseDate(a.date), a.from) - at(parseDate(b.date), b.from)).map(taskCard)
        : empty('No tienes tareas.', 'tasks')}
      <Text style={s.label}>Notas</Text>
      {data.notes.map((n) => <Card key={n.id} kind="notes" item={n} title={n.name} sub={n.text} />)}
      <Btn ghost label="Agregar nota" onPress={() => open('notes')} />
    </>
  );
  if (tab === 'Exámenes') body = data.exams.length ? [...data.exams].sort((a, b) => a.week - b.week || a.day - b.day).map(examCard) : empty('Sin exámenes registrados.', 'exams');
  if (tab === 'Ajustes') body = (
    <>
      <Text style={s.label}>Notificaciones</Text>
      <Chips options={[[true, 'Activadas'], [false, 'Apagadas']]} isOn={(v) => data.alerts === v} onPick={(alerts) => save({ ...data, alerts })} />
      <Text style={s.label}>Avisarme antes</Text>
      <Chips options={[5, 10, 15, 30, 45, 60, 120].map((m) => [m, m < 60 ? `${m} min` : `${m / 60} h`])} isOn={(v) => data.lead === v} onPick={(lead) => save({ ...data, lead })} />
      <Text style={s.label}>Tareas y exámenes: avisar también un día antes</Text>
      <Chips options={[[true, 'Sí'], [false, 'No']]} isOn={(v) => data.dayBefore === v} onPick={(dayBefore) => save({ ...data, dayBefore })} />
      <Picker mode="date" label="Lunes de la semana 1" value={data.start} onChange={(start) => save({ ...data, start })} />
    </>
  );

  const navItem = (name, icon) => (
    <Pressable key={name} onPress={() => setTab(name)} style={s.navItem}>
      <Ionicons name={tab === name ? icon : `${icon}-outline`} size={24} color={tab === name ? RED : GRAY} />
      <Text style={{ fontSize: 11, fontWeight: '700', color: tab === name ? RED : GRAY }}>{name}</Text>
    </Pressable>
  );

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: RED }} edges={['top']}>
      <StatusBar style="light" />
      <View style={s.header}>
        <View>
          <Text style={{ color: '#FFD5DB', fontWeight: '700' }}>UTP +Note</Text>
          <Text style={s.h1}>{tab}</Text>
        </View>
        <Pressable onPress={() => setTab('Ajustes')} style={s.gear}><Ionicons name="settings-outline" size={24} color={WHITE} /></Pressable>
      </View>
      <ScrollView style={s.body} contentContainerStyle={{ padding: 18, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">{body}</ScrollView>
      <SafeAreaView edges={['bottom']} style={{ backgroundColor: WHITE }}>
        <View style={s.nav}>
          {navItem('Inicio', 'home')}{navItem('Cursos', 'book')}
          <Pressable onPress={() => { tap(); setMenu(true); }} style={s.fab}><Ionicons name="add" size={36} color={WHITE} /></Pressable>
          {navItem('Tareas', 'checkbox')}{navItem('Exámenes', 'school')}
        </View>
      </SafeAreaView>

      <Sheet visible={menu} title="¿Qué vas a agregar?" onClose={() => setMenu(false)}>
        <Btn icon="book" label="Curso" onPress={() => open('courses')} />
        <Btn icon="checkbox" label="Tarea" onPress={() => open('tasks')} />
        <Btn icon="school" label="Examen" onPress={() => open('exams')} />
        <Btn icon="document-text-outline" label="Nota" onPress={() => open('notes')} />
      </Sheet>

      <Modal visible={!!form} animationType="slide" onRequestClose={() => setForm(null)}>
        {form && (
          <SafeAreaView style={{ flex: 1, backgroundColor: BG }}>
            <ScrollView contentContainerStyle={{ padding: 20 }} keyboardShouldPersistTaps="handled">
              <Text style={s.h2}>{form.id ? 'Editar' : 'Agregar'} {NAMES[form.kind]}</Text>
              {form.kind === 'notes' ? (
                <>
                  <Field label="Título de la nota" value={form.name} onChangeText={set('name')} />
                  <Field label="Apunte" value={form.text} onChangeText={set('text')} multiline textAlignVertical="top" style={[s.input, { minHeight: 120 }]} />
                </>
              ) : form.kind === 'courses' ? (
                <>
                  <Field label="Nombre del curso" value={form.name} onChangeText={set('name')} />
                  <Field label="Sección" value={form.section} onChangeText={set('section')} />
                  <Field label="Docente (opcional)" value={form.teacher} onChangeText={set('teacher')} />
                  {form.sessions.map((x, i) => (
                    <View key={i} style={s.box}>
                      <Text style={s.title}>Clase {i + 1}</Text>
                      <Chips options={DAYS.map((d, j) => [j, d])} isOn={(v) => x.day === v} onPick={(v) => setSession(i, 'day', v)} />
                      <Picker label="Inicio" value={x.from} onChange={(v) => setSession(i, 'from', v)} />
                      <Picker label="Fin" value={x.to} onChange={(v) => setSession(i, 'to', v)} />
                      <Field label="Aula (opcional)" value={x.room} onChangeText={(v) => setSession(i, 'room', v)} />
                      {form.sessions.length > 1 && <Btn ghost label="Quitar clase" onPress={() => set('sessions')(form.sessions.filter((_, j) => j !== i))} />}
                    </View>
                  ))}
                  <Btn ghost label="+ Otro día de clase" onPress={() => set('sessions')([...form.sessions, { day: 0, from: '', to: '' }])} />
                </>
              ) : (
                <>
                  <Text style={s.label}>Curso</Text>
                  <Chips options={data.courses.map((c) => [c.id, `${c.name} ${c.section || ''}`])} isOn={(v) => form.courseId === v} onPick={set('courseId')} />
                  {form.kind === 'tasks' ? (
                    <>
                      <Field label="Título de la tarea" value={form.name} onChangeText={set('name')} />
                      <Picker mode="date" label="Fecha de entrega" value={form.date} onChange={set('date')} />
                    </>
                  ) : (
                    <>
                      <Text style={s.label}>Tipo de examen</Text>
                      <Chips options={TYPES.map((t) => [t, t])} isOn={(v) => form.type === v} onPick={set('type')} />
                      <Text style={s.label}>Semana</Text>
                      <Chips options={Array.from({ length: 18 }, (_, i) => [i + 1, i + 1])} isOn={(v) => form.weeks.includes(v)}
                        onPick={(v) => set('weeks')(form.id ? [v] : form.weeks.includes(v) ? form.weeks.filter((w) => w !== v) : [...form.weeks, v])} />
                      <Text style={s.label}>Día</Text>
                      <Chips options={DAYS.map((d, i) => [i, d])} isOn={(v) => form.day === v} onPick={set('day')} />
                      {!first && <Picker mode="date" label="Lunes de la semana 1" value={form.start} onChange={set('start')} />}
                    </>
                  )}
                  <Picker label="Hora" value={form.from} onChange={set('from')} />
                </>
              )}
              <Btn label="Guardar" onPress={submit} />
              {form.id && <Btn ghost label="Eliminar" onPress={remove} />}
              <Btn ghost label="Cancelar" onPress={() => setForm(null)} />
            </ScrollView>
            {dialogView}
          </SafeAreaView>
        )}
      </Modal>
      {!form && dialogView}
    </SafeAreaView>
  );
}

export default function App() {
  return <SafeAreaProvider><Main /></SafeAreaProvider>;
}

const row = { flexDirection: 'row', alignItems: 'center' };
const s = StyleSheet.create({
  header: { ...row, justifyContent: 'space-between', padding: 20 },
  h1: { color: WHITE, fontSize: 32, fontWeight: '900' },
  h2: { fontSize: 24, fontWeight: '900', color: INK, marginBottom: 8 },
  gear: { backgroundColor: '#FFFFFF33', borderRadius: 16, padding: 10 },
  body: { backgroundColor: BG, borderTopLeftRadius: 28, borderTopRightRadius: 28 },
  hero: { ...row, backgroundColor: INK, borderRadius: 22, padding: 20, marginBottom: 14, gap: 16 },
  heroNum: { color: RED, fontSize: 48, fontWeight: '900' },
  heroText: { color: WHITE, fontWeight: '600', lineHeight: 22 },
  between: { ...row, justifyContent: 'space-between', marginBottom: 6 },
  arrow: { fontSize: 32, color: RED, paddingHorizontal: 16 },
  dayBox: { alignItems: 'center', paddingVertical: 10, width: '13.2%', borderRadius: 16, backgroundColor: WHITE },
  card: { ...row, backgroundColor: WHITE, borderRadius: 18, padding: 16, marginBottom: 10, gap: 12, elevation: 2 },
  bar: { width: 5, alignSelf: 'stretch', borderRadius: 3, backgroundColor: RED },
  check: { width: 28, height: 28, borderRadius: 14, borderWidth: 2, borderColor: RED, alignItems: 'center', justifyContent: 'center' },
  tag: { color: RED, backgroundColor: SOFT, fontWeight: '800', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 10 },
  title: { fontSize: 16, fontWeight: '800', color: INK },
  sub: { color: GRAY, lineHeight: 20 },
  empty: { paddingVertical: 30, alignItems: 'center' },
  nav: { ...row, paddingVertical: 8 },
  navItem: { flex: 1, alignItems: 'center' },
  fab: { width: 62, height: 62, borderRadius: 22, backgroundColor: RED, alignItems: 'center', justifyContent: 'center', marginTop: -30, elevation: 6 },
  shade: { flex: 1, backgroundColor: '#0008', justifyContent: 'flex-end' },
  sheet: { backgroundColor: WHITE, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 22, paddingBottom: 34 },
  grip: { width: 40, height: 5, borderRadius: 3, backgroundColor: '#DDD', alignSelf: 'center', marginBottom: 14 },
  btn: { flexDirection: 'row', justifyContent: 'center', gap: 8, backgroundColor: RED, borderRadius: 16, padding: 15, alignItems: 'center', alignSelf: 'stretch', marginTop: 12 },
  btnText: { color: WHITE, fontWeight: '800', fontSize: 16 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginVertical: 6 },
  chip: { backgroundColor: WHITE, borderWidth: 1, borderColor: '#E2E2E6', borderRadius: 14, paddingHorizontal: 14, paddingVertical: 9 },
  chipOn: { backgroundColor: RED, borderColor: RED },
  label: { marginTop: 14, marginBottom: 6, fontWeight: '800', color: INK },
  input: { backgroundColor: WHITE, borderRadius: 14, borderWidth: 1, borderColor: '#E2E2E6', padding: 14, fontSize: 16, color: INK },
  picker: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  box: { backgroundColor: SOFT, borderRadius: 18, padding: 14, marginTop: 16 },
});
