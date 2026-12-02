import React from 'react';
import { render, screen } from '@testing-library/react';
import RestOverlay from '../RestOverlay';

const rows = [
  {
    domain: 'elementalSpheres',
    label: 'Elemental Spheres',
    beforeText: '2/12 · arcane, ember',
    afterText: '0/12 · none',
    statusText: 'Resets',
    outcome: 'reset'
  },
  {
    domain: 'musicalNotes',
    label: 'Musical Notes',
    beforeText: '4/35',
    afterText: '4/35',
    statusText: 'Unchanged',
    outcome: 'unchanged'
  }
];

describe('RestOverlay resource preview', () => {
  test('shows the selected rest outcome for each supported resource', () => {
    const onClose = jest.fn();
    render(
      <RestOverlay
        isOpen
        restType="long"
        preview={rows}
        onClose={onClose}
      />
    );

    expect(screen.getByLabelText('Long rest resource preview')).toBeInTheDocument();
    expect(screen.getByTestId('rest-preview-elementalSpheres')).toHaveTextContent('Elemental Spheres');
    expect(screen.getByTestId('rest-preview-elementalSpheres')).toHaveTextContent('2/12 · arcane, ember');
    expect(screen.getByTestId('rest-preview-elementalSpheres')).toHaveTextContent('0/12 · none');
    expect(screen.getByTestId('rest-preview-elementalSpheres')).toHaveTextContent('Resets');
    expect(screen.getByTestId('rest-preview-musicalNotes')).toHaveTextContent('Unchanged');
  });

  test('omits the resource panel when there is no supported preview', () => {
    render(
      <RestOverlay
        isOpen
        restType="travel"
        customText="The road goes on."
        preview={[]}
        onClose={jest.fn()}
      />
    );

    expect(screen.queryByLabelText(/resource preview/i)).not.toBeInTheDocument();
  });
});
