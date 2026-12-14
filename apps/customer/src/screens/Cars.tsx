import { useState } from 'react';
import { CAR_TYPES, type Car, type CarType, type Transmission } from '@app/shared';
import { Card, ErrorText, track, useAction, useLoad } from '@app/web';
import { api } from '../api';

export function CarsScreen() {
  const cars = useLoad(() => api.get<Car[]>('/api/cars'), []);
  const [form, setForm] = useState({ make: '', model: '', regNumber: '', transmission: 'manual' as Transmission, carType: 'hatchback' as CarType });
  const add = useAction();
  const remove = useAction();

  return (
    <>
      <h1>My cars</h1>
      {cars.data?.map((c) => (
        <Card key={c.id}>
          <div className="row between">
            <div>
              <strong>
                {c.make} {c.model}
              </strong>
              <div className="muted">
                {c.regNumber} · {c.transmission} · {c.carType}
              </div>
            </div>
            <button
              className="danger small"
              disabled={remove.busy}
              onClick={() => confirm('Remove this car?') && remove.run(async () => (await api.del(`/api/cars/${c.id}`), cars.reload()))}
            >
              Remove
            </button>
          </div>
        </Card>
      ))}
      <ErrorText error={remove.error ?? cars.error} />

      <form
        className="card stack"
        onSubmit={(e) => {
          e.preventDefault();
          add.run(async () => {
            await api.post('/api/cars', form);
            track('car_added');
            setForm({ ...form, make: '', model: '', regNumber: '' });
            await cars.reload();
          });
        }}
      >
        <h2>Add a car</h2>
        <div className="row" style={{ flexWrap: 'nowrap' }}>
          <label style={{ flex: 1 }}>
            Make
            <input value={form.make} onChange={(e) => setForm({ ...form, make: e.target.value })} placeholder="Maruti" required />
          </label>
          <label style={{ flex: 1 }}>
            Model
            <input value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} placeholder="Swift" required />
          </label>
        </div>
        <label>
          Registration number
          <input
            value={form.regNumber}
            onChange={(e) => setForm({ ...form, regNumber: e.target.value.toUpperCase() })}
            placeholder="KA01AB1234"
            required
          />
        </label>
        <div className="row" style={{ flexWrap: 'nowrap' }}>
          <label style={{ flex: 1 }}>
            Transmission
            <select value={form.transmission} onChange={(e) => setForm({ ...form, transmission: e.target.value as Transmission })}>
              <option value="manual">Manual</option>
              <option value="automatic">Automatic</option>
            </select>
          </label>
          <label style={{ flex: 1 }}>
            Type
            <select value={form.carType} onChange={(e) => setForm({ ...form, carType: e.target.value as CarType })}>
              {CAR_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t[0].toUpperCase() + t.slice(1)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <ErrorText error={add.error} />
        <button className="primary" disabled={add.busy}>
          Save car
        </button>
      </form>
    </>
  );
}
