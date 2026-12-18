import React from 'react';
import { FieldSelect as Select } from '../../src/components/field-select';
import { useControl } from './fixture';

export function FieldSelect(props) {
  useControl('select', props);
  return <Select {...props} />;
}
