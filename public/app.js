for (const form of document.querySelectorAll('form[data-confirm]')) {
  form.addEventListener('submit', event => {
    if (!window.confirm(form.dataset.confirm)) event.preventDefault();
  });
}

const copy = document.querySelector('[data-copy]');
if (copy) {
  const link = document.querySelector('[data-copy-link]');
  link.value = new URL(link.value, window.location.origin).href;
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(link.value);
      copy.textContent = 'Copied';
    } catch {
      link.select();
      copy.textContent = 'Link selected';
    }
  });
}

for (const group of document.querySelectorAll('[data-required-checks="true"]')) {
  const boxes = [...group.querySelectorAll('input')];
  const validate = () => boxes[0].setCustomValidity(boxes.some(input => input.checked) ? '' : 'Select at least one option.');
  group.addEventListener('change', validate);
  validate();
}

const form = document.querySelector('#event-editor');
if (form) setupEditor(form);

function setupEditor(form) {
  const panes = [...form.querySelectorAll('[data-pane]')];
  const steps = [...form.querySelectorAll('[data-step]')];
  const previous = document.querySelector('#previous-step');
  const next = document.querySelector('#next-step');
  const preview = document.querySelector('#preview-event');
  const alert = document.querySelector('#editor-error');
  const dialog = document.querySelector('#preview-dialog');
  const builders = {
    sections: document.querySelector('#sections-builder'),
    fields: document.querySelector('#fields-builder'),
    tickets: document.querySelector('#tickets-builder')
  };
  let currentStep = 0;
  let busy = false;
  form.noValidate = true;

  function showStep(index) {
    currentStep = index;
    for (const [index, pane] of panes.entries()) {
      pane.hidden = index !== currentStep;
      if (pane.hidden) steps[index].removeAttribute('aria-current');
      else steps[index].setAttribute('aria-current', 'step');
    }
    previous.hidden = currentStep === 0;
    next.hidden = currentStep === panes.length - 1;
  }

  function validate(pane) {
    const invalid = [...pane.querySelectorAll('input, select, textarea')].find(control => !control.checkValidity());
    if (!invalid) return true;
    showStep(panes.indexOf(pane));
    invalid.reportValidity();
    return false;
  }

  const templates = {
    sections: '<label>Section heading<input data-prop="title" maxlength="100" required></label><label>Content<textarea data-prop="body" maxlength="3000"></textarea></label><label>Section image (optional)<input data-image type="file" accept="image/png,image/jpeg,image/webp"></label>',
    fields: '<div class="grid two"><label>Field label<input data-prop="label" maxlength="100" required></label><label>Field type<select data-prop="type"><option value="text">Short text</option><option value="textarea">Long text</option><option value="email">Email</option><option value="tel">Phone</option><option value="number">Number</option><option value="select">Dropdown</option><option value="radio">Radio</option><option value="checkbox">Checkboxes</option><option value="date">Date</option></select></label></div><label class="check"><input type="checkbox" data-prop="required"> Required</label><label data-options>Options (one per line)<textarea data-prop="options" maxlength="1000"></textarea></label>',
    tickets: '<div class="grid two"><label>Ticket name<input data-prop="name" maxlength="100" required></label><label>Quantity<input data-prop="quantity" type="number" min="1" max="1000000" required></label></div>'
  };

  function builderButton(label, onClick) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'button secondary small';
    button.textContent = label;
    button.addEventListener('click', onClick);
    return button;
  }

  function addRow(kind, item) {
    const host = builders[kind];
    const row = document.createElement('div');
    row.className = 'builder-row stack';
    row.dataset.id = item.id || '';
    row.dataset.identity = item.identity || '';
    row.dataset.type = item.type || '';
    row.innerHTML = templates[kind];
    for (const control of row.querySelectorAll('[data-prop]')) {
      const value = item[control.dataset.prop];
      if (control.type === 'checkbox') control.checked = Boolean(value);
      else control.value = value ?? '';
    }

    if (kind === 'fields') {
      const type = row.querySelector('[data-prop="type"]');
      const optionControl = row.querySelector('[data-prop="options"]');
      const updateOptions = () => {
        const needsChoices = ['select', 'radio', 'checkbox'].includes(type.value);
        optionControl.closest('label').hidden = !needsChoices;
        optionControl.required = needsChoices;
      };
      updateOptions();
      type.addEventListener('change', updateOptions);
      if (item.identity) {
        type.disabled = true;
        row.querySelector('[data-prop="required"]').disabled = true;
      }
    }

    if (kind === 'sections' && item.image) {
      const picture = document.createElement('img');
      picture.className = 'thumbnail';
      picture.alt = '';
      picture.src = item.image;
      const label = document.createElement('label');
      label.className = 'check';
      const remove = document.createElement('input');
      remove.type = 'checkbox';
      remove.dataset.prop = 'removeImage';
      label.append(remove, ' Remove current image');
      row.append(picture, label);
    }

    const actions = document.createElement('div');
    actions.className = 'actions';
    if (kind === 'sections') {
      actions.append(
        builderButton('Move up', () => row.previousElementSibling?.before(row)),
        builderButton('Move down', () => row.nextElementSibling?.after(row))
      );
    }
    if (!item.identity) actions.append(builderButton('Remove', () => row.remove()));
    row.append(actions);
    host.append(row);
    return row;
  }

  for (const [kind, host] of Object.entries(builders)) {
    for (const item of JSON.parse(host.dataset.items)) addRow(kind, item);
  }

  for (const button of form.querySelectorAll('[data-add]')) {
    button.addEventListener('click', () => {
      const kind = button.dataset.add;
      const section = document.querySelector('#section-template').value;
      const defaults = {
        sections: { title: section, type: section },
        fields: { label: '', type: 'text', required: false },
        tickets: { name: '', quantity: 100 }
      };
      addRow(kind, defaults[kind]).querySelector('input').focus();
    });
  }

  function bundle() {
    const body = new FormData(form);
    for (const [kind, host] of Object.entries(builders)) {
      const items = [...host.children].map((row, index) => {
        const item = { id: row.dataset.id };
        if (kind === 'sections') {
          item.type = row.dataset.type;
          const file = row.querySelector('[data-image]').files[0];
          if (file) body.set('section-image-' + index, file);
        }
        for (const control of row.querySelectorAll('[data-prop]')) {
          item[control.dataset.prop] = control.type === 'checkbox' ? control.checked : control.value;
        }
        return item;
      });
      body.set(kind, JSON.stringify(items));
    }
    return body;
  }

  async function send(isPreview) {
    if (busy || !panes.every(validate)) return;
    busy = true;
    alert.hidden = true;
    const savers = [preview, form.querySelector('[type="submit"]')];
    const pending = isPreview ? preview : savers[1];
    const original = pending.textContent;
    const endpoint = form.dataset.endpoint + (isPreview ? '?preview' : '');
    for (const button of savers) button.disabled = true;
    pending.textContent = isPreview ? 'Preparing preview…' : 'Saving…';
    try {
      const response = await fetch(endpoint, { method: 'POST', body: bundle(), headers: { Accept: 'application/json' } });
      if (!response.ok) throw new Error((await response.json()).error || 'The event could not be saved.');
      if (isPreview) {
        dialog.querySelector('iframe').srcdoc = await response.text();
        dialog.showModal();
      } else {
        window.location.assign((await response.json()).location);
      }
    } catch (error) {
      alert.textContent = error.message || 'Check your connection and try again.';
      alert.hidden = false;
      alert.scrollIntoView({ block: 'nearest' });
    } finally {
      busy = false;
      pending.textContent = original;
      for (const button of savers) button.disabled = false;
    }
  }

  previous.addEventListener('click', () => showStep(currentStep - 1));
  next.addEventListener('click', () => {
    if (validate(panes[currentStep])) showStep(currentStep + 1);
  });
  for (const [index, button] of steps.entries()) button.addEventListener('click', () => showStep(index));
  form.addEventListener('submit', event => {
    event.preventDefault();
    void send(false);
  });
  preview.addEventListener('click', () => void send(true));
}
