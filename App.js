import { useEffect, useState } from 'react';
import { Alert, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';

const RED = '#C8102E', BLACK = '#111111', WHITE = '#FFFFFF', GRAY = '#6B6B6B', LINE = '#E8E8E8';
const DAYS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const TYPES = ['Práctica calificada', 'Parcial', 'Final', 'Proyecto', 'Exposición', 'Otro'];
const TABS = ['Semana', 'Cursos', 'Tareas', 'Exámenes', 'Ajustes'];
const KEY = 'horario-utp-v1';
const EMPTY = { courses: [], tasks: [], exams: [], start: '', lead: '30', alerts: true };

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false,
  }),
});

// ---------- Fechas ----------
const parseDate = (s) => {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec((s || '').trim());
  if (!m) return null;
  const d = new Date(+m[3], +m[2] - 1, +m[1]);
  return d.getDate() === +m[1] && d.getMonth() === +m[2] - 1 ? d : null;
};
const parseTime = (s) => {
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec((s || '').trim());
  return m ? [+m[1], +m[2]] : null;
};
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const monday = (d) => addDays(d, -((d.getDay() + 6) % 7));
const fmt = (d) => `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`;
const at = (d, time) => { const x = new Date(d); x.setHours(...parseTime(time), 0, 0); return x; };
const examDate = (e, start) => {
  const s = parseDate(start);
  return s ? addDays(monday(s), (e.week - 1) * 7 + e.day) : null;
};
const mins = (t) => { const [h, m] = parseTime(t); return h * 60 + m; };

// ---------- Alertas (locales, sin internet) ----------
async function schedule(data) {
  await Notifications.cancelAllScheduledNotificationsAsync();
  if (!data.alerts) return;
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('clases', {
      name: 'Clases y pendientes', importance: Notifications.AndroidImportance.HIGH,
    });
  }
  const { granted } = await Notifications.requestPermissionsAsync();
  if (!granted) return;
  const lead = Number(data.lead) || 0;
  const { WEEKLY, DATE } = Notifications.SchedulableTriggerInputTypes;
  const send = (title, body, trigger) =>
    Notifications.scheduleNotificationAsync({ content: { title, body }, trigger: { ...trigger, channelId: 'clases' } });

  for (const c of data.courses) {
    let total = c.day * 1440 + mins(c.from) - lead;
    total = (total + 10080) % 10080;
    await send(c.name, `Clase a las ${c.from} ${c.room || ''}`, {
      type: WEEKLY,
      weekday: ((Math.floor(total / 1440) + 1) % 7) + 1, // Expo: 1 = domingo
      hour: Math.floor((total % 1440) / 60),
      minute: total % 60,
    });
  }
  const events = [
    ...data.tasks.filter((t) => !t.done).map((t) => ({ title: `Entrega: ${t.name}`, when: at(parseDate(t.date), t.from) })),
    ...data.exams.filter(() => parseDate(data.start)).map((e) => ({ title: `${e.type}: ${e.course}`, when: at(examDate(e, data.start), e.from) })),
  ].sort((a, b) => a.when - b.when);
  let count = 0;
  for (const ev of events) {
    for (const before of [1440, lead]) {
      const date = new Date(ev.when.getTime() - before * 60000);
      if (date > new Date() && count < 40) {
        await send(ev.title, `${fmt(ev.when)} a las ${ev.when.toTimeString().slice(0, 5)}`, { type: DATE, date });
        count++;
      }
    }
  }
}
let queue = Promise.resolve();
const reschedule = (data) => { queue = queue.then(() => schedule(data)).catch(console.warn); };

// ---------- Componentes ----------
const Chips = ({ options, value, onChange }) => (
  <View style={s.chips}>
    {options.map(([v, label]) => (
      <Pressable key={v} onPress={() => onChange(v)} style={[s.chip, value === v && s.chipOn]}>
        <Text style={{ color: value === v ? WHITE : BLACK }}>{label}</Text>
      </Pressable>
    ))}
  </View>
);

const Field = ({ label, ...props }) => (
  <View>
    <Text style={s.label}>{label}</Text>
    <TextInput style={s.input} placeholderTextColor="#AAA" {...props} />
  </View>
);

const Row = ({ title, sub, onPress, onCheck, done, strong }) => (
  <Pressable onPress={onPress} style={[s.row, strong && { borderLeftColor: RED }]}>
    {onCheck && (
      <Pressable onPress={onCheck} hitSlop={10} style={[s.check, done && { backgroundColor: RED }]}>
        <Text style={{ color: WHITE }}>{done ? '✓' : ''}</Text>
      </Pressable>
    )}
    <View style={{ flex: 1 }}>
      <Text style={[s.title, done && { textDecorationLine: 'line-through', color: GRAY }]}>{title}</Text>
      <Text style={s.sub}>{sub}</Text>
    </View>
  </Pressable>
);

function Main() {
  const [data, setData] = useState(null);
  const [tab, setTab] = useState('Semana');
  const [form, setForm] = useState(null);
  const [offset, setOffset] = useState(0);

  useEffect(() => {
    AsyncStorage.getItem(KEY)
      .then((raw) => { const d = raw ? { ...EMPTY, ...JSON.parse(raw) } : EMPTY; setData(d); reschedule(d); })
      .catch(() => Alert.alert('No se pudieron leer tus datos', 'Cierra la app y vuelve a abrirla.'));
  }, []);

  if (!data) return null;

  const save = (next) => {
    setData(next);
    AsyncStorage.setItem(KEY, JSON.stringify(next)).catch(() => Alert.alert('No se pudo guardar'));
    reschedule(next);
  };
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));
  const list = { Cursos: 'courses', Tareas: 'tasks', Exámenes: 'exams' }[tab];

  const openNew = () => {
    if (tab === 'Semana') return Alert.alert('¿Qué quieres agregar?', '', [
      { text: 'Curso', onPress: () => { setTab('Cursos'); setForm({ kind: 'courses', day: 0 }); } },
      { text: 'Tarea', onPress: () => { setTab('Tareas'); setForm({ kind: 'tasks', date: fmt(new Date()), from: '23:59' }); } },
      { text: 'Cancelar', style: 'cancel' },
    ]);
    if (list === 'courses') setForm({ kind: list, day: 0 });
    if (list === 'tasks') setForm({ kind: list, date: fmt(new Date()), from: '23:59' });
    if (list === 'exams') setForm({ kind: list, day: 0, type: 'Parcial', weeks: '5,10,15,18', from: '08:00' });
  };

  const submit = () => {
    const f = { ...form };
    const fail = (m) => Alert.alert('Revisa los datos', m);
    if (f.kind !== 'exams' && !f.name?.trim()) return fail('Escribe un nombre.');
    if (!parseTime(f.from)) return fail('Usa la hora en formato 24 h, por ejemplo 13:45.');
    if (f.kind === 'courses' && (!parseTime(f.to) || mins(f.to) <= mins(f.from))) return fail('La hora de fin debe ser posterior a la de inicio.');
    if (f.kind === 'tasks' && !parseDate(f.date)) return fail('Usa la fecha como día/mes/año, por ejemplo 15/04/2027.');
    let items = [{ ...f, id: f.id || String(Date.now()) }];
    if (f.kind === 'exams') {
      if (!f.course?.trim()) return fail('Elige o escribe el curso.');
      const weeks = String(f.weeks).split(',').map(Number);
      if (weeks.some((w) => !Number.isInteger(w) || w < 1 || w > 18)) return fail('Las semanas van del 1 al 18, separadas por comas.');
      items = weeks.map((week, i) => ({ ...f, week, weeks: String(week), id: (f.id && i === 0) ? f.id : `${Date.now()}-${i}` }));
    }
    save({ ...data, [f.kind]: [...data[f.kind].filter((x) => x.id !== f.id), ...items] });
    setForm(null);
  };

  const remove = () => Alert.alert('¿Eliminar?', 'No se puede deshacer.', [
    { text: 'Cancelar', style: 'cancel' },
    { text: 'Eliminar', style: 'destructive', onPress: () => { save({ ...data, [form.kind]: data[form.kind].filter((x) => x.id !== form.id) }); setForm(null); } },
  ]);

  const toggle = (t) => save({ ...data, tasks: data.tasks.map((x) => (x.id === t.id ? { ...x, done: !x.done } : x)) });
  const courseRow = (c, prefix = '') => <Row key={c.id} title={c.name} sub={`${prefix}${c.from} a ${c.to}  ${c.room || ''}`} onPress={() => setForm({ ...c, kind: 'courses' })} />;
  const taskRow = (t) => <Row key={t.id} strong done={t.done} title={t.name} sub={`Entrega ${t.date}, ${t.from}  ${t.course || ''}`} onCheck={() => toggle(t)} onPress={() => setForm({ ...t, kind: 'tasks' })} />;
  const examRow = (e) => {
    const d = examDate(e, data.start);
    return <Row key={e.id} strong title={`${e.type}: ${e.course}`} sub={`Semana ${e.week}, ${d ? `${DAYS[e.day]} ${fmt(d)}` : DAYS[e.day]}, ${e.from}`} onPress={() => setForm({ ...e, kind: 'exams' })} />;
  };

  const weekStart = addDays(monday(new Date()), offset * 7);
  const first = parseDate(data.start);
  const weekNo = first ? Math.round((weekStart - monday(first)) / 604800000) + 1 : null;
  const empty = (msg) => <Text style={s.empty}>{msg}</Text>;

  let body;
  if (tab === 'Semana') body = (
    <>
      <View style={s.nav}>
        <Pressable onPress={() => setOffset(offset - 1)} hitSlop={12}><Text style={s.arrow}>‹</Text></Pressable>
        <Pressable onPress={() => setOffset(0)}><Text style={s.title}>{weekNo >= 1 && weekNo <= 18 ? `Semana ${weekNo}` : `Del ${fmt(weekStart)}`}</Text></Pressable>
        <Pressable onPress={() => setOffset(offset + 1)} hitSlop={12}><Text style={s.arrow}>›</Text></Pressable>
      </View>
      {DAYS.map((name, i) => {
        const date = addDays(weekStart, i), key = fmt(date);
        const rows = [
          ...data.courses.filter((c) => c.day === i).sort((a, b) => mins(a.from) - mins(b.from)).map((c) => courseRow(c)),
          ...data.tasks.filter((t) => fmt(parseDate(t.date)) === key).map(taskRow),
          ...data.exams.filter((e) => e.week === weekNo && e.day === i).map(examRow),
        ];
        const today = key === fmt(new Date());
        return (
          <View key={name}>
            <Text style={[s.day, today && { color: RED }]}>{name} {date.getDate()}{today ? ', hoy' : ''}</Text>
            {rows.length ? rows : <Text style={s.sub}>Libre</Text>}
          </View>
        );
      })}
    </>
  );
  if (tab === 'Cursos') body = data.courses.length
    ? [...data.courses].sort((a, b) => a.day - b.day || mins(a.from) - mins(b.from)).map((c) => courseRow(c, `${DAYS[c.day]} `))
    : empty('Toca + para registrar tu primer curso.');
  if (tab === 'Tareas') body = data.tasks.length
    ? [...data.tasks].sort((a, b) => !!a.done - !!b.done || at(parseDate(a.date), a.from) - at(parseDate(b.date), b.from)).map(taskRow)
    : empty('No tienes tareas. Toca + para agregar una.');
  if (tab === 'Exámenes') body = data.exams.length
    ? [...data.exams].sort((a, b) => a.week - b.week || a.day - b.day).map(examRow)
    : empty('Toca + para registrar evaluaciones (semanas 5, 10, 15 y 18).');
  if (tab === 'Ajustes') body = (
    <>
      <Text style={s.label}>Alertas</Text>
      <Chips options={[[true, 'Activadas'], [false, 'Apagadas']]} value={data.alerts} onChange={(alerts) => save({ ...data, alerts })} />
      <Text style={s.label}>Avisarme antes</Text>
      <Chips options={['10', '15', '30', '45', '60'].map((m) => [m, `${m} min`])} value={data.lead} onChange={(lead) => save({ ...data, lead })} />
      <Field label="Inicio del ciclo (lunes de la semana 1)" placeholder="día/mes/año" value={data.start} onChangeText={(start) => save({ ...data, start })} />
      {!!data.start && !first && <Text style={{ color: RED }}>Escribe la fecha completa, por ejemplo 22/03/2027.</Text>}
    </>
  );

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: RED }} edges={['top']}>
      <StatusBar style="light" />
      <View style={s.header}><Text style={s.h1}>{tab}</Text></View>
      <ScrollView style={{ backgroundColor: WHITE }} contentContainerStyle={{ padding: 16, paddingBottom: 90 }} keyboardShouldPersistTaps="handled">{body}</ScrollView>
      {tab !== 'Ajustes' && <Pressable style={s.fab} onPress={openNew}><Text style={s.plus}>+</Text></Pressable>}
      <SafeAreaView edges={['bottom']} style={{ backgroundColor: BLACK }}>
        <View style={{ flexDirection: 'row' }}>
          {TABS.map((t) => (
            <Pressable key={t} onPress={() => setTab(t)} style={[s.tab, tab === t && { borderTopColor: RED }]}>
              <Text style={{ color: tab === t ? WHITE : '#999', fontSize: 12 }}>{t}</Text>
            </Pressable>
          ))}
        </View>
      </SafeAreaView>

      <Modal visible={!!form} animationType="slide" onRequestClose={() => setForm(null)}>
        {form && (
          <SafeAreaView style={{ flex: 1, backgroundColor: WHITE }}>
            <ScrollView contentContainerStyle={{ padding: 20 }} keyboardShouldPersistTaps="handled">
              <Text style={s.formTitle}>{form.id ? 'Editar' : 'Agregar'} {{ courses: 'curso', tasks: 'tarea', exams: 'evaluación' }[form.kind]}</Text>
              {form.kind !== 'exams' && <Field label="Nombre" value={form.name} onChangeText={set('name')} />}
              {form.kind !== 'courses' && (
                <>
                  <Field label="Curso" value={form.course} onChangeText={set('course')} />
                  <Chips options={[...new Set(data.courses.map((c) => c.name))].map((n) => [n, n])} value={form.course} onChange={set('course')} />
                </>
              )}
              {form.kind === 'exams' && (
                <>
                  <Text style={s.label}>Tipo</Text>
                  <Chips options={TYPES.map((t) => [t, t])} value={form.type} onChange={set('type')} />
                  <Field label="Semanas (puedes poner varias)" value={form.weeks} onChangeText={set('weeks')} keyboardType="numbers-and-punctuation" />
                </>
              )}
              {form.kind !== 'tasks' && <Chips options={DAYS.map((d, i) => [i, d])} value={form.day} onChange={set('day')} />}
              {form.kind === 'tasks' && <Field label="Fecha de entrega" placeholder="día/mes/año" value={form.date} onChangeText={set('date')} />}
              <Field label={form.kind === 'tasks' ? 'Hora límite' : 'Hora de inicio'} placeholder="13:00" value={form.from} onChangeText={set('from')} />
              {form.kind === 'courses' && (
                <>
                  <Field label="Hora de fin" placeholder="13:45" value={form.to} onChangeText={set('to')} />
                  <Field label="Aula o enlace (opcional)" value={form.room} onChangeText={set('room')} />
                </>
              )}
              <Pressable style={s.button} onPress={submit}><Text style={s.buttonText}>Guardar</Text></Pressable>
              {form.id && <Pressable onPress={remove}><Text style={s.link}>Eliminar</Text></Pressable>}
              <Pressable onPress={() => setForm(null)}><Text style={[s.link, { color: BLACK }]}>Cancelar</Text></Pressable>
            </ScrollView>
          </SafeAreaView>
        )}
      </Modal>
    </SafeAreaView>
  );
}

export default function App() {
  return <SafeAreaProvider><Main /></SafeAreaProvider>;
}

const s = StyleSheet.create({
  header: { backgroundColor: RED, paddingHorizontal: 20, paddingVertical: 18 },
  h1: { color: WHITE, fontSize: 30, fontWeight: '800' },
  nav: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  arrow: { fontSize: 34, color: RED, paddingHorizontal: 12 },
  day: { fontSize: 17, fontWeight: '800', color: BLACK, marginTop: 18, marginBottom: 6 },
  row: { flexDirection: 'row', alignItems: 'center', padding: 12, marginBottom: 8, borderWidth: 1, borderColor: LINE, borderLeftWidth: 5, borderLeftColor: BLACK, borderRadius: 6 },
  title: { fontSize: 16, fontWeight: '700', color: BLACK },
  sub: { color: GRAY, marginTop: 2 },
  empty: { color: GRAY, textAlign: 'center', marginTop: 50 },
  check: { width: 26, height: 26, borderWidth: 2, borderColor: RED, borderRadius: 6, marginRight: 12, alignItems: 'center', justifyContent: 'center' },
  fab: { position: 'absolute', right: 20, bottom: 90, width: 58, height: 58, borderRadius: 29, backgroundColor: RED, alignItems: 'center', justifyContent: 'center', elevation: 4 },
  plus: { color: WHITE, fontSize: 32 },
  tab: { flex: 1, alignItems: 'center', paddingVertical: 14, borderTopWidth: 4, borderTopColor: BLACK },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginVertical: 8 },
  chip: { borderWidth: 1, borderColor: BLACK, borderRadius: 20, paddingHorizontal: 14, paddingVertical: 8 },
  chipOn: { backgroundColor: RED, borderColor: RED },
  label: { marginTop: 14, marginBottom: 4, fontWeight: '700', color: BLACK },
  input: { borderWidth: 1, borderColor: '#CCC', borderRadius: 6, padding: 12, fontSize: 16, color: BLACK },
  formTitle: { fontSize: 24, fontWeight: '800', color: RED },
  button: { backgroundColor: RED, borderRadius: 8, padding: 16, alignItems: 'center', marginTop: 24 },
  buttonText: { color: WHITE, fontWeight: '800', fontSize: 16 },
  link: { color: RED, textAlign: 'center', marginTop: 18, fontWeight: '700' },
});